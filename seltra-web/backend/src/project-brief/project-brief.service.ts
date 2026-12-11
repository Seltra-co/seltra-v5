import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import {
  applyPatch, BriefValidationError, canonicalJson, emptyBrief, selectedDirection, validateBrief,
  type BriefAuthor, type BriefContent, type BriefStatus, type BriefView, type DesignDirection,
} from './brief.schema'

type Row = {
  version: number; status: string; content: Prisma.JsonValue; createdBy: string
  approvedAt: Date | null; approvedBy: string | null; createdAt: Date
}
type Tx = Prisma.TransactionClient

const SELECT = { version: true, status: true, content: true, createdBy: true, approvedAt: true, approvedBy: true, createdAt: true } as const

export type BriefHandoff = { briefVersion: number; brief: BriefView; selectedDirection: DesignDirection | null }

/**
 * The Project Brief service: the authoritative record of what was agreed for one app.
 *
 * - Every change appends a version (`baseVersion` must be the latest: optimistic concurrency).
 * - Writes for one app are serialised by a transaction-scoped advisory lock, and the unique
 *   (tenantAppId, version) index is the backstop, so two writers can never both win.
 * - Approval names the exact version; approving anything but the latest is refused (BRIEF_STALE).
 * - A later change supersedes an approval: Build only ever receives the approved latest version.
 */
@Injectable()
export class ProjectBriefService {
  /** Latest version (or a given one) for an app; null when the app has no brief yet. */
  async get(tenantAppId: string, version?: number): Promise<BriefView | null> {
    const row = await prisma.projectBrief.findFirst({
      where: { tenantAppId, ...(version !== undefined ? { version } : {}) },
      orderBy: { version: 'desc' },
      select: SELECT,
    })
    return row ? toView(row) : null
  }

  /** Append a version. `baseVersion` 0 creates the first one. */
  async patch(tenantAppId: string, input: { baseVersion: number; patch: unknown; by: BriefAuthor; origin?: BriefContent['origin'] }): Promise<BriefView> {
    return this.write(tenantAppId, input.baseVersion, input.by, (current) => applyPatch(current ?? emptyBrief(input.origin), input.patch))
  }

  /** The merchant's "Choose this": records the selection as a new version. */
  async chooseDirection(tenantAppId: string, input: { baseVersion: number; directionId: string; by: BriefAuthor }): Promise<BriefView> {
    return this.write(tenantAppId, input.baseVersion, input.by, (current) => {
      if (!current) throw new BriefValidationError('selectedDirectionId', 'there are no directions to choose from yet')
      return applyPatch(current, { selectedDirectionId: input.directionId })
    })
  }

  /** "Approve and build": only the exact latest version can be approved. Idempotent for that version. */
  async approve(tenantAppId: string, input: { version: number; by: string }): Promise<BriefView> {
    return prisma.$transaction(async (tx) => {
      await lock(tx, tenantAppId)
      const latest = await latestRow(tx, tenantAppId)
      if (!latest) throw new NotFoundException({ code: 'BRIEF_NOT_FOUND', message: 'This project has no plan to approve yet.' })
      if (latest.version !== input.version)
        throw new ConflictException({ code: 'BRIEF_STALE', message: 'The plan changed. Review the current version.', latestVersion: latest.version })
      if (latest.status === 'approved') return toView(latest)
      const content = validateBrief(latest.content)
      if (content.directions.some((d) => !d.superseded) && !selectedDirection(content))
        throw new BadRequestException({ code: 'BRIEF_DIRECTION_REQUIRED', message: 'Choose a design direction before approving.' })
      const approvedAt = new Date()
      const updated = await tx.projectBrief.updateMany({
        where: { tenantAppId, version: input.version, status: 'draft' },
        data: { status: 'approved', approvedAt, approvedBy: input.by.slice(0, 120) },
      })
      if (updated.count !== 1)
        throw new ConflictException({ code: 'BRIEF_STALE', message: 'The plan changed. Review the current version.', latestVersion: latest.version })
      return toView({ ...latest, status: 'approved', approvedAt, approvedBy: input.by.slice(0, 120) })
    })
  }

  /**
   * What Build receives: the exact approved version and the complete selected design spec.
   * Refused when that version is not approved or a newer version exists (the merchant changed the plan).
   */
  async handoff(tenantAppId: string, briefVersion: number): Promise<BriefHandoff> {
    const latest = await this.get(tenantAppId)
    if (!latest) throw new NotFoundException({ code: 'BRIEF_NOT_FOUND', message: 'This project has no plan yet.' })
    if (latest.version !== briefVersion || latest.status !== 'approved')
      throw new ConflictException({ code: 'BRIEF_STALE', message: 'The plan changed. Review and approve the current version.', latestVersion: latest.version })
    return { briefVersion, brief: latest, selectedDirection: selectedDirection(latest) ?? null }
  }

  /**
   * Recovery path: the repo copy (`.seltra/brief.json`) seeds the database only when the database has no
   * brief for the app (for example a project restored from GitHub). It never overwrites a newer record.
   */
  async importIfMissing(tenantAppId: string, file: unknown, by: BriefAuthor = 'seltra'): Promise<{ imported: boolean; brief: BriefView | null }> {
    const parsed = parseRepoCopy(file)
    return prisma.$transaction(async (tx) => {
      await lock(tx, tenantAppId)
      const latest = await latestRow(tx, tenantAppId)
      if (latest) return { imported: false, brief: toView(latest) }
      const row = await tx.projectBrief.create({
        data: { tenantAppId, version: 1, status: 'draft', content: parsed as unknown as Prisma.InputJsonValue, createdBy: by },
        select: SELECT,
      })
      return { imported: true, brief: toView(row) }
    })
  }

  private async write(tenantAppId: string, baseVersion: number, by: BriefAuthor, next: (current: BriefContent | null) => BriefContent): Promise<BriefView> {
    if (!Number.isInteger(baseVersion) || baseVersion < 0) throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'baseVersion must be a whole number.' })
    try {
      return await prisma.$transaction(async (tx) => {
        await lock(tx, tenantAppId)
        const latest = await latestRow(tx, tenantAppId)
        const latestVersion = latest?.version ?? 0
        if (latestVersion !== baseVersion)
          throw new ConflictException({ code: 'BRIEF_CONFLICT', message: 'The plan was changed by someone else. Reload it and try again.', latestVersion })
        const current = latest ? validateBrief(latest.content) : null
        const content = next(current)
        // Nothing changed: keep the version (retries and double clicks do not create noise).
        if (latest && current && canonicalJson(current) === canonicalJson(content)) return toView(latest)
        const row = await tx.projectBrief.create({
          data: { tenantAppId, version: latestVersion + 1, status: 'draft', content: content as unknown as Prisma.InputJsonValue, createdBy: by },
          select: SELECT,
        })
        // An approval only ever covers the version it named.
        await tx.projectBrief.updateMany({ where: { tenantAppId, status: 'approved' }, data: { status: 'superseded' } })
        return toView(row)
      })
    } catch (error) {
      if (error instanceof BriefValidationError) throw new BadRequestException({ code: 'BRIEF_INVALID', message: error.message })
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException({ code: 'BRIEF_CONFLICT', message: 'The plan was changed by someone else. Reload it and try again.' })
      throw error
    }
  }
}

async function lock(tx: Tx, tenantAppId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'project-brief:' + tenantAppId}))`
}

function latestRow(tx: Tx, tenantAppId: string): Promise<Row | null> {
  return tx.projectBrief.findFirst({ where: { tenantAppId }, orderBy: { version: 'desc' }, select: SELECT })
}

export function toView(row: Row): BriefView {
  const content = validateBrief(row.content)
  return {
    ...content,
    version: row.version,
    status: (['draft', 'approved', 'superseded'].includes(row.status) ? row.status : 'draft') as BriefStatus,
    updatedAt: row.createdAt.toISOString(),
    updatedBy: row.createdBy === 'merchant' ? 'merchant' : 'seltra',
    ...(row.status === 'approved' && row.approvedAt ? { approved: { version: row.version, at: row.approvedAt.toISOString(), by: row.approvedBy ?? 'merchant' } } : {}),
  }
}

/** The repo copy is a BriefView; keep only the content fields and validate them. */
export function parseRepoCopy(file: unknown): BriefContent {
  const value = typeof file === 'string' ? safeJson(file) : file
  if (!value || typeof value !== 'object') throw new BadRequestException({ code: 'BRIEF_INVALID', message: 'The saved plan file is not valid.' })
  const { version: _v, status: _s, updatedAt: _u, updatedBy: _b, approved: _a, ...content } = value as Record<string, unknown>
  try {
    return validateBrief(content)
  } catch (error) {
    if (error instanceof BriefValidationError) throw new BadRequestException({ code: 'BRIEF_INVALID', message: error.message })
    throw error
  }
}

function safeJson(text: string): unknown {
  try { return JSON.parse(text) } catch { return undefined }
}

/** The repository copy written to `.seltra/brief.json`: the view, in stable key order. */
export function repoCopy(view: BriefView): string {
  return canonicalJson(view)
}
