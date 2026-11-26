import { Injectable, Logger } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import { CAPABILITY_VERSION, CollectionDeclaration, ProjectCapabilities, needsProjectDatabase, normalizeCapabilities } from './capabilities'
import { ProjectDataDb, ProjectServicesUnavailableError, PROJECT_SCHEMA, SCHEMA_VERSION } from './project-data.db'

export type ProjectStatus = 'PROVISIONING' | 'READY' | 'FAILED' | 'SUSPENDED' | 'DELETING'

export interface ProjectRecord {
  appId: string
  tenantId: string
  status: ProjectStatus
  capabilities: ProjectCapabilities
  publishableKey: string
  allowedOrigins: string[]
  limits: Partial<ProjectLimits>
  schemaVersion: number
  errorCode: string | null
  deletedAt: Date | null
  previewOrigin: string | null
}

export interface ProjectLimits { maxRecords: number; maxUsers: number; maxRequestsPerMinute: number; maxEmailsPerDay: number }
export const DEFAULT_LIMITS: ProjectLimits = {
  maxRecords: Number(process.env.PROJECT_MAX_RECORDS) || 20_000,
  maxUsers: Number(process.env.PROJECT_MAX_USERS) || 5_000,
  maxRequestsPerMinute: Number(process.env.PROJECT_MAX_RPM) || 600,
  maxEmailsPerDay: Number(process.env.PROJECT_MAX_EMAILS_PER_DAY) || 200,
}

const t = (name: string) => `"${PROJECT_SCHEMA}"."${name}"`
const RETENTION_DAYS = Number(process.env.PROJECT_DELETE_RETENTION_DAYS) || 30
const KEY_CACHE_TTL_MS = 15_000

type Row = { app_id: string; tenant_id: string; status: ProjectStatus; capabilities: unknown; publishable_key: string; allowed_origins: string[]; limits: unknown; schema_version: number; error_code: string | null; deleted_at: Date | null; preview_origin: string | null }
const toRecord = (r: Row): ProjectRecord => ({
  appId: r.app_id, tenantId: r.tenant_id, status: r.status,
  capabilities: normalizeCapabilities(r.capabilities, 'planner'),
  publishableKey: r.publishable_key, allowedOrigins: r.allowed_origins ?? [],
  limits: (r.limits && typeof r.limits === 'object' ? r.limits : {}) as Partial<ProjectLimits>,
  schemaVersion: r.schema_version, errorCode: r.error_code, deletedAt: r.deleted_at, previewOrigin: r.preview_origin ?? null,
})

export function normalizeOrigin(value: string): string | null {
  try {
    const url = new URL(value)
    const devHost = /^(localhost|127\.0\.0\.1)$/.test(url.hostname) || (process.env.NODE_ENV !== 'production' && /\.localhost$/.test(url.hostname))
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && devHost)) return null
    return url.origin
  } catch { return null }
}

@Injectable()
export class ProvisioningService {
  private readonly logger = new Logger('ProjectProvisioning')
  private readonly keyCache = new Map<string, { at: number; project: ProjectRecord | null }>()

  /** Set by the files service so R2 objects are erased before project rows disappear. */
  onPurge?: (appId: string) => Promise<unknown>

  constructor(private readonly db: ProjectDataDb) {}

  get configured() { return this.db.configured }

  /**
   * Idempotent: safe to retry after a partial failure. Never creates resources for a manifest that does not need them.
   * Returns the public configuration (publishable key + service URL); the registry row holds no database credentials.
   */
  async ensureProvisioned(input: { tenantId: string; appId: string; capabilities: ProjectCapabilities; origins?: string[] }): Promise<ProjectRecord> {
    const capabilities = normalizeCapabilities(input.capabilities, input.capabilities.declaredBy)
    if (!needsProjectDatabase(capabilities)) throw new ProjectServicesUnavailableError('SERVICES_NOT_REQUIRED', 'The project manifest does not require project services.')
    const origins = this.originsFor(input.origins)
    try {
      const record = await this.db.service(async (tx) => {
        const existing = await tx.$queryRawUnsafe<Row[]>(`SELECT * FROM ${t('projects')} WHERE app_id = $1 FOR UPDATE`, input.appId)
        if (existing[0]) {
          if (existing[0].tenant_id !== input.tenantId) throw new ProjectServicesUnavailableError('PROJECT_OWNERSHIP_MISMATCH', 'This project belongs to another tenant.')
          const merged = [...new Set([...(existing[0].allowed_origins ?? []), ...origins])]
          const rows = await tx.$queryRawUnsafe<Row[]>(
            `UPDATE ${t('projects')} SET capabilities = $2::jsonb, capability_version = $3, allowed_origins = $4::text[], status = CASE WHEN status IN ('SUSPENDED','DELETING') THEN status ELSE 'READY' END, error_code = NULL, schema_version = $5, deleted_at = CASE WHEN status = 'DELETING' THEN deleted_at ELSE NULL END, updated_at = now() WHERE app_id = $1 RETURNING *`,
            input.appId, JSON.stringify(capabilities), CAPABILITY_VERSION, merged, SCHEMA_VERSION)
          return rows[0]
        }
        const rows = await tx.$queryRawUnsafe<Row[]>(
          `INSERT INTO ${t('projects')} (app_id, tenant_id, status, capabilities, capability_version, publishable_key, allowed_origins, schema_version)
           VALUES ($1, $2, 'READY', $3::jsonb, $4, $5, $6::text[], $7) RETURNING *`,
          input.appId, input.tenantId, JSON.stringify(capabilities), CAPABILITY_VERSION, newPublishableKey(), origins, SCHEMA_VERSION)
        return rows[0]
      })
      await this.syncCollections(record.app_id, capabilities.data.collections ?? [])
      this.keyCache.delete(record.publishable_key)
      this.logger.log(JSON.stringify({ event: 'project_provisioned', appId: input.appId, tenantId: input.tenantId, applicationType: capabilities.applicationType }))
      return toRecord(record)
    } catch (error) {
      if (error instanceof ProjectServicesUnavailableError) throw error
      const code = 'PROVISIONING_FAILED'
      // Log the error class only: driver messages can embed connection details.
      this.logger.error(JSON.stringify({ event: 'project_provisioning_failed', appId: input.appId, tenantId: input.tenantId, errorName: error instanceof Error ? error.name : 'unknown', code }))
      throw new ProjectServicesUnavailableError(code, 'Project services could not be provisioned. It is safe to retry.')
    }
  }

  async syncCollections(appId: string, collections: CollectionDeclaration[]) {
    if (!collections.length) return
    await this.db.withApp(appId, async (tx) => {
      for (const c of collections) {
        await tx.$executeRawUnsafe(
          `INSERT INTO ${t('collections')} (app_id, name, access, fields) VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (app_id, name) DO UPDATE SET access = EXCLUDED.access, fields = EXCLUDED.fields, updated_at = now()`,
          appId, c.name, c.access, JSON.stringify(c.fields ?? {}))
      }
    })
  }

  async get(appId: string): Promise<ProjectRecord | null> {
    const rows = await this.db.service((tx) => tx.$queryRawUnsafe<Row[]>(`SELECT * FROM ${t('projects')} WHERE app_id = $1`, appId))
    return rows[0] ? toRecord(rows[0]) : null
  }

  /** Resolves the app from a publishable key. A short cache keeps hot SPA traffic off the registry. */
  async resolveKey(key: string): Promise<ProjectRecord | null> {
    if (!/^pk_[A-Za-z0-9_-]{20,64}$/.test(key)) return null
    const cached = this.keyCache.get(key)
    if (cached && Date.now() - cached.at < KEY_CACHE_TTL_MS) return cached.project
    const rows = await this.db.service((tx) => tx.$queryRawUnsafe<Row[]>(`SELECT * FROM ${t('projects')} WHERE publishable_key = $1 AND deleted_at IS NULL`, key))
    const project = rows[0] ? toRecord(rows[0]) : null
    if (this.keyCache.size > 2000) this.keyCache.clear()
    this.keyCache.set(key, { at: Date.now(), project })
    return project
  }

  async addOrigins(appId: string, origins: string[]) {
    const clean = this.originsFor(origins)
    if (!clean.length) return
    await this.db.service((tx) => tx.$executeRawUnsafe(
      `UPDATE ${t('projects')} SET allowed_origins = (SELECT array_agg(DISTINCT o) FROM unnest(allowed_origins || $2::text[]) o), updated_at = now() WHERE app_id = $1`, appId, clean))
    this.keyCache.clear()
  }

  /** Records the sandbox preview origin (unique per app) so the editor preview can fetch its key via `bootstrap`. */
  async setPreviewOrigin(appId: string, origin: string | null) {
    const clean = origin ? normalizeOrigin(origin) : null
    if (origin && !clean) return
    await this.db.service((tx) => tx.$executeRawUnsafe(
      `UPDATE ${t('projects')} SET preview_origin = $2, allowed_origins = CASE WHEN $2::text IS NULL THEN allowed_origins ELSE (SELECT array_agg(DISTINCT o) FROM unnest(allowed_origins || ARRAY[$2]::text[]) o) END, updated_at = now() WHERE app_id = $1`, appId, clean))
    this.keyCache.clear()
  }

  /** Preview bootstrap: only an app whose registered preview origin equals the caller's Origin gets its (public) key. */
  async resolvePreview(origin: string): Promise<ProjectRecord | null> {
    const clean = normalizeOrigin(origin)
    if (!clean) return null
    const rows = await this.db.service((tx) => tx.$queryRawUnsafe<Row[]>(`SELECT * FROM ${t('projects')} WHERE preview_origin = $1 AND status = 'READY' AND deleted_at IS NULL`, clean))
    return rows[0] ? toRecord(rows[0]) : null
  }

  async rotatePublishableKey(appId: string): Promise<string> {
    const key = newPublishableKey()
    const rows = await this.db.service((tx) => tx.$executeRawUnsafe(`UPDATE ${t('projects')} SET publishable_key = $2, updated_at = now() WHERE app_id = $1`, appId, key))
    if (!rows) throw new ProjectServicesUnavailableError('PROJECT_NOT_FOUND', 'Project not found.')
    this.keyCache.clear()
    return key
  }

  /** Merge-updates per-project limits (e.g. the guardian throttling an abused project). Reversible by setting them back. */
  async setLimits(appId: string, limits: Partial<ProjectLimits>) {
    await this.db.service((tx) => tx.$executeRawUnsafe(`UPDATE ${t('projects')} SET limits = limits || $2::jsonb, updated_at = now() WHERE app_id = $1`, appId, JSON.stringify(limits)))
    this.keyCache.clear()
  }

  async setStatus(appId: string, status: ProjectStatus, errorCode?: string) {
    await this.db.service((tx) => tx.$executeRawUnsafe(`UPDATE ${t('projects')} SET status = $2, error_code = $3, updated_at = now() WHERE app_id = $1`, appId, status, errorCode ?? null))
    this.keyCache.clear()
  }

  /** Soft delete: the API stops serving immediately; data is purged after the retention window. */
  async scheduleDeletion(appId: string) {
    await this.db.service((tx) => tx.$executeRawUnsafe(
      `UPDATE ${t('projects')} SET status = 'DELETING', deleted_at = now(), purge_after = now() + ($2 || ' days')::interval, updated_at = now() WHERE app_id = $1`, appId, String(RETENTION_DAYS)))
    this.keyCache.clear()
  }

  async purgeExpired(): Promise<number> {
    const due = await this.db.service((tx) => tx.$queryRawUnsafe<Array<{ app_id: string }>>(`SELECT app_id FROM ${t('projects')} WHERE purge_after IS NOT NULL AND purge_after < now()`))
    for (const { app_id } of due) await this.purgeNow(app_id)
    return due.length
  }

  async purgeNow(appId: string) {
    if (this.onPurge) await this.onPurge(appId).catch(() => undefined)
    await this.db.withApp(appId, async (tx) => {
      for (const table of ['records', 'collections', 'app_sessions', 'app_users', 'auth_events', 'auth_tokens', 'files', 'usage_daily']) {
        await tx.$executeRawUnsafe(`DELETE FROM ${t(table)} WHERE app_id = $1`, appId)
      }
    })
    await this.db.service((tx) => tx.$executeRawUnsafe(`DELETE FROM ${t('projects')} WHERE app_id = $1`, appId))
    this.keyCache.clear()
  }

  /** Internal ops backup of ONE project (includes password hashes: never expose through a merchant/public API). */
  async backupProject(appId: string) {
    return this.db.withApp(appId, async (tx) => ({
      version: 1, appId, takenAt: new Date().toISOString(),
      collections: await tx.$queryRawUnsafe(`SELECT name, access, fields FROM ${t('collections')} WHERE app_id = $1`, appId),
      records: await tx.$queryRawUnsafe(`SELECT collection, id, owner_id, data, version, created_at, updated_at FROM ${t('records')} WHERE app_id = $1`, appId),
      users: await tx.$queryRawUnsafe(`SELECT id, email, password_hash, name, role, email_verified, disabled, created_at FROM ${t('app_users')} WHERE app_id = $1`, appId),
    }))
  }

  /** Idempotent restore (upserts by primary key). Sessions are intentionally not restored: users must sign in again. */
  async restoreProject(appId: string, backup: Awaited<ReturnType<ProvisioningService['backupProject']>>) {
    if (backup.appId !== appId) throw new ProjectServicesUnavailableError('BACKUP_APP_MISMATCH', 'Backup belongs to a different project.')
    await this.db.withApp(appId, async (tx) => {
      for (const c of backup.collections as any[]) await tx.$executeRawUnsafe(`INSERT INTO ${t('collections')} (app_id, name, access, fields) VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (app_id, name) DO UPDATE SET access = EXCLUDED.access, fields = EXCLUDED.fields`, appId, c.name, c.access, JSON.stringify(c.fields ?? {}))
      for (const u of backup.users as any[]) await tx.$executeRawUnsafe(`INSERT INTO ${t('app_users')} (app_id, id, email, password_hash, name, role, email_verified, disabled, created_at) VALUES ($1,$2::uuid,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (app_id, id) DO NOTHING`, appId, u.id, u.email, u.password_hash, u.name, u.role, u.email_verified, u.disabled, u.created_at)
      for (const r of backup.records as any[]) await tx.$executeRawUnsafe(`INSERT INTO ${t('records')} (app_id, collection, id, owner_id, data, version, created_at, updated_at) VALUES ($1,$2,$3::uuid,$4::uuid,$5::jsonb,$6,$7,$8) ON CONFLICT (app_id, collection, id) DO UPDATE SET data = EXCLUDED.data, version = EXCLUDED.version, updated_at = EXCLUDED.updated_at`, appId, r.collection, r.id, r.owner_id, JSON.stringify(r.data), r.version, r.created_at, r.updated_at)
    })
  }

  publicConfig(project: Pick<ProjectRecord, 'appId' | 'publishableKey'>) {
    const base = (process.env.PROJECT_SERVICES_PUBLIC_URL || process.env.PUBLIC_API_URL || '').replace(/\/+$/, '')
    return {
      VITE_SELTRA_SERVICES_URL: base ? `${base}/api/v5/app-services/v1` : '',
      VITE_SELTRA_APP_ID: project.appId,
      VITE_SELTRA_APP_KEY: project.publishableKey,
    }
  }

  private originsFor(extra: string[] = []): string[] {
    const configured = (process.env.PROJECT_SERVICES_EXTRA_ORIGINS ?? '').split(',')
    const dev = process.env.NODE_ENV === 'production' ? [] : ['http://localhost:5173', 'http://localhost:8080', 'http://localhost:3000', 'http://127.0.0.1:5173']
    return [...new Set([...extra, ...configured, ...dev].map((o) => normalizeOrigin(o.trim())).filter((o): o is string => Boolean(o)))]
  }
}

function newPublishableKey() { return `pk_${randomBytes(24).toString('base64url')}` }
