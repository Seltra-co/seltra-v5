// seltra-web/backend/src/builder/builder.service.ts
import { ForbiddenException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Cron } from '@nestjs/schedule'
import { Optional } from '@nestjs/common'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { prisma } from '../db'
import { Prisma } from '@prisma/client'
import { resolveUserIdFromAuthorization } from '../auth/resolve-user'
import { planLimits } from '../common/plan-limits'
import { CreditsService } from '../credits/credits.service'
import { creditSummary, nextUtcCreditReset } from '../common/credit-plan'
import type { ModelRole } from '../ai/model-router'
import { provisionEngineKey } from '../engine/engine-key'
import { deterministicPromptIntent, resolvePromptIntent } from './prompt-intent'
import { searchPreviewPhotos, sourceStockImage } from './stock-image'
import { ProjectServicesService } from '../project-services/project-services.service'
import { ProductsService } from '../store/products.service'
import { blueprintClassifierText } from '../project-services/capabilities'

function workspaceFileMime(filePath: string) {
  const extension = filePath.toLowerCase().split('.').pop()
  const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', svg: 'image/svg+xml' }
  return extension ? types[extension] : undefined
}

function appManifestRoot(app: { corePath?: string | null; name?: string | null }) {
  const corePathParts = app.corePath?.replaceAll('\\', '/').split('/').filter(Boolean) ?? []
  const slug = corePathParts.at(-1)
    || app.name?.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80)
  return slug ? `apps/${slug}` : undefined
}

function redactedErrorStack(error: unknown) {
  let stack = error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error)
  for (const value of Object.values(process.env)) {
    if (typeof value === 'string' && value.length >= 8) stack = stack.split(value).join('[redacted]')
  }
  return stack
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [redacted]')
    .replace(/((?:token|secret|password|authorization|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[redacted]')
}

type TenantSessionLookup = {
  id: string
  ownerId: string | null
  status: string
  slug: string
  coreWorkspaceKey: string | null
  creditWorkspaceId: string | null
  owner: { plan: string; email: string; deletedAt: Date | null } | null
}

@Injectable()
export class BuilderService {
  private readonly logger = new Logger(BuilderService.name)
  private readonly tenantLookupCache = new Map<string, { expiresAt: number; value: TenantSessionLookup }>()
  private wsTicketIssuedCount = 0
  private wsTicketFailureCount = 0
  constructor(private readonly jwt: JwtService, private readonly credits: CreditsService, @Optional() private readonly projectServices?: ProjectServicesService, @Optional() private readonly products?: ProductsService) {}

  private coreSecret() {
    const secret = process.env.CORE_TOKEN_SECRET
    if (!secret || secret.length < 32) throw new Error('CORE_TOKEN_SECRET must contain at least 32 characters')
    return secret
  }

  private async runIsTerminal(runId: string) {
    const run = await prisma.run.findUnique({ where: { id: runId }, select: { state: true } })
    return !run || ['completed', 'failed', 'stopped', 'interrupted'].includes(run.state)
  }

  private async findTenantSession(tenantId: string): Promise<TenantSessionLookup | null> {
    const now = Date.now()
    const cached = this.tenantLookupCache.get(tenantId)
    if (cached && cached.expiresAt > now) return cached.value
    if (cached) this.tenantLookupCache.delete(tenantId)

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, ownerId: true, status: true, slug: true, coreWorkspaceKey: true, creditWorkspaceId: true, owner: { select: { plan: true, email: true, deletedAt: true } } },
    })
    if (!tenant) return null
    if (this.tenantLookupCache.size >= 256) {
      const oldest = this.tenantLookupCache.keys().next().value
      if (oldest) this.tenantLookupCache.delete(oldest)
    }
    this.tenantLookupCache.set(tenantId, { expiresAt: now + 1_000, value: tenant })
    return tenant
  }

  private async findOwnedTenantSession(tenantId: string, userId: string): Promise<TenantSessionLookup | null> {
    const tenant = await this.findTenantSession(tenantId)
    return tenant?.ownerId === userId ? tenant : null
  }

  private async measureSessionStage<T>(projectId: string, requestId: string, stage: string, work: () => Promise<T>): Promise<T> {
    const startedAt = Date.now()
    try { return await work() }
    finally { this.logger.log(JSON.stringify({ event: 'core_project_session_stage', requestId, projectId, stage, durationMs: Date.now() - startedAt })) }
  }

  async createSession(authorization: string | undefined, tenantId: string) {
    const requestStartedAt = Date.now()
    const requestId = randomUUID()
    this.logger.log(JSON.stringify({ event: 'core_project_phase', requestId, projectId: tenantId, phase: 'project session request', at: new Date(requestStartedAt).toISOString() }))
    const userId = await this.measureSessionStage(tenantId, requestId, 'authorization', () => resolveUserIdFromAuthorization(authorization, this.jwt))
    if (!userId) throw new ForbiddenException('Authentication is required to start a builder session.')
    const tenant = await this.measureSessionStage(tenantId, requestId, 'tenant lookup', () => this.findOwnedTenantSession(tenantId, userId))
    if (!tenant) {
      // Operator diagnostics only: the client always gets the same 404 so it
      // cannot probe which project IDs exist. No user identifiers are logged.
      const exists = Boolean(await this.findTenantSession(tenantId))
      this.logger.warn(JSON.stringify({ event: 'core_project_session_rejected', requestId, projectId: tenantId, stage: 'tenant lookup', reason: exists ? 'owner_mismatch' : 'missing' }))
      throw new NotFoundException('Workspace not found.')
    }
    if (tenant.status !== 'active') throw new ForbiddenException('This workspace is not active.')
    const plan = tenant.owner?.plan ?? 'free'
    const [creditAccount, coreWorkspaceKey] = await Promise.all([
      this.measureSessionStage(tenantId, requestId, 'credit snapshot', () => this.credits.getAccountSnapshot(userId, plan)),
      this.measureSessionStage(tenantId, requestId, 'workspace key allocation', async () => {
        let coreWorkspaceKey = tenant.coreWorkspaceKey
        if (coreWorkspaceKey) return coreWorkspaceKey
        // The tenant UUID remains the signed workspace id if a short key collides.
        for (let attempt = 0; attempt < 4 && !coreWorkspaceKey; attempt += 1) {
          const candidate = randomBytes(9).toString('hex').slice(0, 12)
          const result = await prisma.tenant.updateMany({
            where: { id: tenant.id, coreWorkspaceKey: null },
            data: { coreWorkspaceKey: candidate },
          })
          if (result.count) coreWorkspaceKey = candidate
          else coreWorkspaceKey = (await prisma.tenant.findUnique({ where: { id: tenant.id }, select: { coreWorkspaceKey: true } }))?.coreWorkspaceKey ?? null
        }
        if (!coreWorkspaceKey) throw new Error('Could not allocate a workspace key')
        return coreWorkspaceKey
      }),
    ])

    const coreToken = await this.measureSessionStage(tenantId, requestId, 'core token signing', () => this.jwt.signAsync(
      { workspaceId: tenant.id, creditWorkspaceId: userId, coreWorkspaceKey, storeSlug: tenant.slug, plan, email: tenant.owner?.email ?? '', jti: randomUUID() },
      { secret: this.coreSecret(), algorithm: 'HS256', issuer: 'seltra-api', audience: 'seltra-core', subject: userId!, expiresIn: '10m' },
    ))
    const response = {
      coreToken,
      expiresIn: 600,
      workspaceId: tenant.id,
      creditWorkspaceId: userId,
      coreWorkspaceKey,
      storeSlug: tenant.slug,
      plan,
      limits: { ...planLimits(plan), aiCredits: creditSummary(creditAccount) },
    }
    this.logger.log(JSON.stringify({ event: 'core_project_phase', requestId, projectId: tenantId, phase: 'project session response', at: new Date().toISOString(), durationMs: Date.now() - requestStartedAt }))
    return response
  }

  async promptIntent(authorization: string | undefined, prompt: string) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (!userId) throw new ForbiddenException('Authentication is required to name a project.')
    const startedAt = Date.now()
    const account = process.env.MODEL_ACCOUNT_ID ?? process.env.CLOUDFLARE_ACCOUNT_ID
    const apiKey = process.env.MODEL_API_KEY ?? process.env.CLOUDFLARE_API_TOKEN
    const baseUrl = account
      ? `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/v1`
      : (process.env.MODEL_BASE_URL ?? '')
    const model = process.env.AI_MODEL_FAST ?? process.env.AI_MODEL_DEFAULT ?? ''
    const result = await resolvePromptIntent({ prompt, baseUrl, model, apiKey, timeoutMs: 1_200 })
    this.logger.log(JSON.stringify({ event: 'builder_intent_ready', durationMs: Date.now() - startedAt, modelConfigured: Boolean(model && apiKey && baseUrl), source: result.intent ? 'model' : 'fallback' }))
    return result ?? deterministicPromptIntent(prompt)
  }

  /** Real photos for Plan design-direction previews. Signed-in merchants only; links, never stored bytes. */
  async previewPhotos(authorization: string | undefined, query: string | undefined, count?: string) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (!userId) throw new ForbiddenException('Authentication is required.')
    return { photos: await searchPreviewPhotos(String(query ?? ''), Number(count ?? 6)) }
  }

  async getCredits(authorization: string | undefined, tenantId?: string) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (!userId) throw new ForbiddenException('Authentication is required to read credits.')
    let plan: string | null | undefined
    if (tenantId) {
      const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, ownerId: userId }, include: { owner: { select: { plan: true } } } })
      if (!tenant) throw new ForbiddenException('You do not have access to this project.')
      plan = tenant.owner?.plan
    } else {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { plan: true } })
      if (!user) throw new ForbiddenException('User account was not found.')
      plan = user.plan
    }
    // Merchant credits (one decimal), with the Free monthly cap and pre-build estimates.
    const { account, monthGranted, periodUsed, heldUnits } = await this.credits.userFacingSummary(userId, plan ?? 'free')
    return creditSummary(account, monthGranted, periodUsed, heldUnits)
  }

  async listApps(authorization: string | undefined, tenantId: string) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (typeof tenantId !== 'string' || !tenantId.trim()) throw new NotFoundException('Workspace not found.')
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, ownerId: userId }, select: { id: true } })
    if (!tenant) throw new NotFoundException('Workspace not found.')
    return prisma.tenantApp.findMany({ where: { tenantId }, orderBy: { updatedAt: 'desc' } })
  }

  async createWsTicket(authorization: string | undefined, tenantId: string, coreToken?: string, runId?: string) {
    const startedAt = Date.now()
    const traceId = runId && /^[a-f0-9-]{36}$/i.test(runId) ? runId : undefined
    try {
      const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
      if (!userId) throw new ForbiddenException('Authentication is required to start a builder session.')
      // A still-valid Core JWT must not mint tickets after its tenant was deleted or access revoked.
      const tenant = await this.findOwnedTenantSession(tenantId, userId)
      if (!tenant || tenant.status !== 'active') throw new ForbiddenException('You do not have access to this workspace.')

      const session = coreToken
        ? await this.jwt.verifyAsync<{ workspaceId?: string; sub?: string; coreWorkspaceKey?: string }>(coreToken, {
            secret: this.coreSecret(), algorithms: ['HS256'], issuer: 'seltra-api', audience: 'seltra-core',
          }).then((claims) => {
            if (claims.workspaceId !== tenantId || claims.sub !== userId || claims.coreWorkspaceKey !== tenant.coreWorkspaceKey)
              throw new UnauthorizedException('Invalid Core session.')
            return { workspaceId: claims.workspaceId }
          })
        : await this.createSession(authorization, tenantId)
      const jti = randomUUID()
      const ticket = await this.jwt.signAsync(
        { workspaceId: session.workspaceId, jti },
        { secret: this.coreSecret(), algorithm: 'HS256', issuer: 'seltra-api', audience: 'seltra-core-ws', subject: session.workspaceId, expiresIn: '30s' },
      )
      await prisma.coreWsTicket.create({
        data: { jti, tenantId: session.workspaceId, expiresAt: new Date(Date.now() + 30_000) },
      })
      this.wsTicketIssuedCount += 1
      this.logger.log(JSON.stringify({ event: 'core_project_phase', projectId: tenantId, ...(traceId ? { traceId } : {}), phase: 'ticket issued', at: new Date().toISOString(), durationMs: Date.now() - startedAt, reusedCoreSession: Boolean(coreToken), issuedCount: this.wsTicketIssuedCount, failedCount: this.wsTicketFailureCount }))
      return { ticket, expiresIn: 30 }
    } catch (error) {
      this.wsTicketFailureCount += 1
      this.logger.warn(JSON.stringify({ event: 'core_project_phase', projectId: tenantId, ...(traceId ? { traceId } : {}), phase: 'ticket failed', at: new Date().toISOString(), durationMs: Date.now() - startedAt, failureCount: this.wsTicketFailureCount, code: error instanceof Error && 'code' in error ? String((error as Error & { code?: unknown }).code ?? error.name) : error instanceof Error ? error.name : 'unknown', stack: redactedErrorStack(error) }))
      throw error
    }
  }

  async redeemWsTicket(ticket: string) {
    let payload: { workspaceId: string; jti: string }
    try {
      payload = await this.jwt.verifyAsync<{ workspaceId: string; jti: string }>(ticket, {
        secret: this.coreSecret(), algorithms: ['HS256'], issuer: 'seltra-api', audience: 'seltra-core-ws',
      })
    } catch {
      throw new UnauthorizedException('Invalid websocket ticket.')
    }
    if (!payload.workspaceId || !payload.jti) throw new UnauthorizedException('Invalid websocket ticket.')
    // Only a ticket that is forged, expired or already used is a 401, which Core does not retry (the page must start
    // over with a new ticket). A busy database or a slow Engine key lookup is a 503, which Core retries at once with
    // the same ticket, so the entitlement is read before the single-use ticket is claimed.
    try {
      const entitlement = await this.entitlement(payload.workspaceId)
      if (!entitlement.active) throw new ForbiddenException('Workspace access is inactive.')
      const engineApiKey = 'engineApiKey' in entitlement ? entitlement.engineApiKey : undefined
      if (!engineApiKey) throw new Error('Active workspace entitlement did not include an Engine key.')
      const claimedTickets = await prisma.$queryRaw<Array<{ tenantId: string }>>(Prisma.sql`
        UPDATE "core_ws_tickets"
        SET "usedAt" = NOW()
        WHERE "jti" = ${payload.jti}
          AND "tenantId" = ${payload.workspaceId}
          AND "usedAt" IS NULL
          AND "expiresAt" > NOW()
        RETURNING "tenantId"
      `)
      if (claimedTickets.length !== 1 || claimedTickets[0].tenantId !== payload.workspaceId) {
        throw new UnauthorizedException('Invalid websocket ticket.')
      }
      return { workspaceId: payload.workspaceId, creditWorkspaceId: entitlement.creditWorkspaceId, userId: entitlement.userId, coreWorkspaceKey: entitlement.coreWorkspaceKey, storeSlug: entitlement.storeSlug, email: entitlement.email, plan: entitlement.plan, engineApiKey }
    } catch (error) {
      if (error instanceof UnauthorizedException || error instanceof ForbiddenException || error instanceof NotFoundException) throw error
      this.logger.warn(JSON.stringify({ event: 'ws_ticket_redeem_unavailable', projectId: payload.workspaceId, errorName: error instanceof Error ? error.name : 'unknown' }))
      throw new ServiceUnavailableException('The builder is busy. Retrying.')
    }
  }

  @Cron('0 * * * *')
  async removeExpiredWsTickets() {
    await prisma.coreWsTicket.deleteMany({ where: { expiresAt: { lt: new Date() } } })
  }

  /**
   * A project starts with a neutral address (never the prompt). When the agent names the brand, and the project has never
   * been published, the address becomes that brand name (once). A published address is never changed here.
   */
  private async adoptBrandAddress(tenantId: string, brandName: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, slug: true, canonical: true, apps: { select: { publishedUrl: true } } } })
    const canonical = (tenant?.canonical ?? {}) as Record<string, unknown>
    if (!tenant || canonical.slugAuto !== true || tenant.apps.some((app) => app.publishedUrl)) return
    if (await prisma.deployment.findFirst({ where: { tenantId }, select: { id: true } })) return
    const base = brandName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
    const reserved = new Set(['www', 'api', 'app', 'admin', 'dashboard', 'commerce', 'mail', 'static', 'assets', 'cdn', 'status', 'help', 'support', 'blog', 'docs', 'new-project', 'new-store'])
    if (base.length < 3 || reserved.has(base)) return
    let slug = base
    for (let suffix = 2; suffix < 50; suffix += 1) {
      const taken = await prisma.tenant.findUnique({ where: { slug }, select: { id: true } }) ?? await prisma.deployment.findFirst({ where: { slug }, select: { id: true } })
      if (!taken || ('id' in taken && taken.id === tenantId)) break
      slug = `${base}-${suffix}`
    }
    if (slug === tenant.slug) return
    await prisma.tenant.update({ where: { id: tenantId }, data: { slug, storeUrl: `${slug}.seltra.co`, canonical: { ...canonical, slugAuto: false } as Prisma.InputJsonObject } })
    this.logger.log(JSON.stringify({ event: 'project_address_adopted_brand', tenantId }))
  }

  async syncApp(input: { tenantId: string; coreAppId: number; name: string; corePath?: string; status: string; previewUrl?: string; publishedUrl?: string; lastCommitSha?: string; version?: number }) {
    return prisma.tenantApp.upsert({
      where: { tenantId_coreAppId: { tenantId: input.tenantId, coreAppId: input.coreAppId } },
      create: input,
      update: { name: input.name, corePath: input.corePath, status: input.status, previewUrl: input.previewUrl, publishedUrl: input.publishedUrl, lastCommitSha: input.lastCommitSha, version: input.version },
    })
  }

  async syncCoreAppState(authorization: string | undefined, input: { tenantId: string; coreAppId: number; name?: string; corePath?: string; status?: string; previewUrl?: string; eventType?: string; blueprint?: Record<string, unknown>; approved?: boolean; workspaceInstanceId?: string; runId?: string; errorCode?: string; errorDetail?: string }) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (typeof input.tenantId !== 'string' || !input.tenantId.trim()) throw new NotFoundException('Workspace not found.')
    if (input.workspaceInstanceId !== undefined && (!input.workspaceInstanceId.trim() || input.workspaceInstanceId.length > 256)) throw new ForbiddenException('Workspace instance ID is invalid.')
    const tenant = await prisma.tenant.findFirst({ where: { id: input.tenantId, ownerId: userId }, select: { id: true } })
    if (!tenant) throw new NotFoundException('Workspace not found.')
    const eventType = input.eventType && /^[a-z0-9._-]{1,80}$/i.test(input.eventType) ? input.eventType : 'app.state.updated'
    const canonicalPreviewUrl = input.previewUrl ? (() => { const url = new URL(input.previewUrl); url.searchParams.delete('preview_token'); return url.toString() })() : undefined
    const failure = input.status === 'failed'
    if (input.blueprint && Buffer.byteLength(JSON.stringify(input.blueprint)) > 64 * 1024) throw new ForbiddenException('Blueprint payload exceeds the storage limit.')
    const visuals = new Map<string, { projectId: string; kind: string; prompt: string | null; storageRef: string }>()
    if (Array.isArray(input.blueprint?.visuals)) {
      for (const visual of input.blueprint.visuals) {
        if (typeof visual !== 'object' || visual === null) continue
        const visualId = typeof visual.id === 'string' ? visual.id.slice(0, 160) : ''
        if (!visualId) continue
        const storageRef = `core:${input.coreAppId}:${visualId}`
        if (!visuals.has(storageRef)) {
          visuals.set(storageRef, {
            projectId: input.tenantId,
            kind: typeof visual.type === 'string' ? visual.type.slice(0, 40) : 'other',
            prompt: typeof visual.prompt === 'string' ? visual.prompt.slice(0, 4000) : null,
            storageRef,
          })
        }
      }
    }
    const app = await prisma.$transaction(async (tx) => {
      const savedApp = await tx.tenantApp.upsert({
      where: { tenantId_coreAppId: { tenantId: input.tenantId, coreAppId: input.coreAppId } },
      create: {
        tenantId: input.tenantId,
        coreAppId: input.coreAppId,
        ...(input.corePath ? { corePath: input.corePath.slice(0, 500) } : {}),
        name: input.name?.trim().slice(0, 120) || `App ${input.coreAppId}`,
        status: input.status ?? 'draft',
        ...(eventType === 'app.build.completed' ? { version: 1 } : {}),
        ...(canonicalPreviewUrl ? { previewUrl: canonicalPreviewUrl } : {}),
        ...(input.workspaceInstanceId ? { workspaceInstanceId: input.workspaceInstanceId } : {}),
        ...(input.runId ? { lastRunId: input.runId } : {}),
        ...(eventType === 'app.build.completed' ? { lastBuildAt: new Date() } : {}),
        ...(failure ? { errorCode: input.errorCode?.slice(0, 100) || 'BUILD_FAILED', errorDetail: input.errorDetail?.slice(0, 2_000) || 'The build failed.' } : input.status && input.status !== 'failed' ? { errorCode: null, errorDetail: null } : {}),
        ...(input.blueprint ? { blueprint: input.blueprint as Prisma.InputJsonObject } : {}),
        ...(input.approved ? { blueprintApprovedAt: new Date() } : {}),
      },
      update: {
        ...(input.name ? { name: input.name.trim().slice(0, 120) } : {}),
        ...(input.corePath ? { corePath: input.corePath.slice(0, 500) } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(eventType === 'app.build.completed' ? { version: { increment: 1 } } : {}),
        ...(canonicalPreviewUrl ? { previewUrl: canonicalPreviewUrl } : {}),
        ...(input.workspaceInstanceId ? { workspaceInstanceId: input.workspaceInstanceId } : {}),
        ...(input.runId ? { lastRunId: input.runId } : {}),
        ...(eventType === 'app.build.completed' ? { lastBuildAt: new Date() } : {}),
        ...(failure ? { errorCode: input.errorCode?.slice(0, 100) || 'BUILD_FAILED', errorDetail: input.errorDetail?.slice(0, 2_000) || 'The build failed.' } : input.status && input.status !== 'failed' ? { errorCode: null, errorDetail: null } : {}),
        ...(input.blueprint ? { blueprint: input.blueprint as Prisma.InputJsonObject } : {}),
        ...(input.approved ? { blueprintApprovedAt: new Date() } : {}),
      },
      })
      if (eventType !== 'app.reconnected') await tx.agentEvent.create({
        data: {
        tenantId: input.tenantId,
        agent: 'supervisor',
        type: eventType,
        action: input.approved ? 'approve_blueprint' : undefined,
        status: 'recorded',
        payload: {
          appId: input.coreAppId,
          appName: savedApp.name,
          ...(input.blueprint ? { blueprint: input.blueprint as Prisma.InputJsonObject } : {}),
          ...(input.previewUrl ? { previewUrl: input.previewUrl } : {}),
          ...(input.approved ? { approved: true } : {}),
        },
        },
      })
      if (visuals.size > 0) {
        const storageRefs = [...visuals.keys()]
        const existingAssets = await tx.projectAsset.findMany({
          where: { projectId: input.tenantId, storageRef: { in: storageRefs } },
          select: { storageRef: true },
        })
        const existingRefs = new Set(existingAssets.map((asset) => asset.storageRef))
        const assetsToCreate = [...visuals]
          .filter(([storageRef]) => !existingRefs.has(storageRef))
          .map(([, asset]) => asset)
        if (assetsToCreate.length > 0) await tx.projectAsset.createMany({ data: assetsToCreate })
      }
      return savedApp
    }, { maxWait: 10_000, timeout: 20_000 })
    if (typeof input.blueprint?.appName === 'string') await this.adoptBrandAddress(input.tenantId, input.blueprint.appName).catch((error) => this.logger.warn(`brand address skipped: ${error instanceof Error ? error.message : error}`))
    if (input.blueprint && this.projectServices) this.syncProjectCapabilities(app.id, input.blueprint, Boolean(input.approved))
    else if (canonicalPreviewUrl && this.projectServices) void this.projectServices.addOriginsForApp(app.id).catch(() => undefined)
    if (input.blueprint && this.products && input.approved) this.syncBlueprintCatalog(input.tenantId, input.blueprint)
    return app
  }

  /**
   * Declares (and, once the merchant approved the plan, provisions) project services. Deliberately off the request
   * path: provisioning is idempotent, records its own status on the app, and a failure must never fail a build sync.
   */
  private syncProjectCapabilities(tenantAppId: string, blueprint: Record<string, unknown>, approved: boolean) {
    const services = this.projectServices!
    void (async () => {
      try {
        const capabilities = await services.declare(tenantAppId, { prompt: blueprintClassifierText(blueprint), plannerManifest: blueprint.capabilities })
        if (approved) await services.provision(tenantAppId, { planApproved: true })
        else if (capabilities.confidence !== 'low') await services.provision(tenantAppId, { planApproved: false })
      } catch (error) {
        this.logger.warn(JSON.stringify({ event: 'project_capability_sync_failed', tenantAppId, errorName: error instanceof Error ? error.name : 'unknown' }))
      }
    })()
  }

  /** Persists the plan's structured catalog into the canonical product service (idempotent; merchant edits are protected). */
  private syncBlueprintCatalog(tenantId: string, blueprint: Record<string, unknown>) {
    const catalog = blueprint.catalog
    const items = catalog && typeof catalog === 'object' && !Array.isArray(catalog) ? (catalog as { products?: unknown }).products : undefined
    if (!Array.isArray(items) || !items.length) return
    void (async () => {
      try {
        const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, ownerId: true } })
        if (!tenant) return
        const result = await this.products!.upsertGenerated(tenant, items)
        this.logger.log(JSON.stringify({ event: 'blueprint_catalog_synced', tenantId, ...result, protectedChanges: result.protectedChanges.length, rejected: result.rejected.length }))
      } catch (error) {
        this.logger.warn(JSON.stringify({ event: 'blueprint_catalog_sync_failed', tenantId, errorName: error instanceof Error ? error.name : 'unknown' }))
      }
    })()
  }

  async retryAsset(authorization: string | undefined, tenantId: string, appIdValue: string, slot: string, prompt: string) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (!userId) throw new ForbiddenException('Authentication is required.')
    const coreAppId = Number(appIdValue)
    if (!tenantId?.trim() || !Number.isSafeInteger(coreAppId) || coreAppId < 1 || !/^[a-z0-9-]{1,64}$/i.test(slot) || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) {
      throw new NotFoundException('Generated asset not found.')
    }
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, ownerId: userId }, select: { id: true } })
    if (!tenant) throw new NotFoundException('Generated asset not found.')
    const app = await prisma.tenantApp.findUnique({ where: { tenantId_coreAppId: { tenantId, coreAppId } }, select: { id: true } })
    if (!app) throw new NotFoundException('Generated asset not found.')
    const storageRef = `core:${coreAppId}:${slot}`
    return prisma.$transaction(async (tx) => {
      const current = await tx.projectAsset.findFirst({ where: { projectId: tenantId, storageRef }, select: { id: true, status: true } })
      if (current?.status === 'generating') return current
      const data = { kind: 'generated_image', slot, prompt: prompt.trim(), status: 'generating', sourceUrl: null, error: null, storageRef }
      if (current) return tx.projectAsset.update({ where: { id: current.id }, data })
      return tx.projectAsset.create({ data: { projectId: tenantId, ...data } })
    })
  }

  async completeAssetRetry(
    authorization: string | undefined,
    tenantId: string,
    appIdValue: string,
    slot: string,
    result: { status: 'generated' | 'failed'; url?: string; error?: string; source?: 'pexels' | 'pixabay' | 'unsplash'; attribution?: string },
  ) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (!userId) throw new ForbiddenException('Authentication is required.')
    const coreAppId = Number(appIdValue)
    if (!tenantId?.trim() || !Number.isSafeInteger(coreAppId) || coreAppId < 1 || !/^[a-z0-9-]{1,64}$/i.test(slot)) {
      throw new NotFoundException('Generated asset not found.')
    }
    const url = result?.url
    const error = result?.error
    if (
      !result || (result.status !== 'generated' && result.status !== 'failed') ||
      (result.status === 'generated' && (typeof url !== 'string' || !/^public\/assets\/[a-z0-9][a-z0-9-]*\.(?:png|jpe?g|webp)$/i.test(url))) ||
      (result.source !== undefined && !['pexels', 'pixabay', 'unsplash'].includes(result.source)) ||
      (result.source !== undefined && (typeof result.attribution !== 'string' || !result.attribution.trim())) ||
      (result.status === 'failed' && (typeof error !== 'string' || !error.trim()))
    ) {
      throw new NotFoundException('Generated asset result is invalid.')
    }
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, ownerId: userId }, select: { id: true } })
    if (!tenant) throw new NotFoundException('Generated asset not found.')
    const app = await prisma.tenantApp.findUnique({ where: { tenantId_coreAppId: { tenantId, coreAppId } }, select: { id: true } })
    if (!app) throw new NotFoundException('Generated asset not found.')
    const storageRef = `core:${coreAppId}:${slot}`
    return prisma.$transaction(async (tx) => {
      const current = await tx.projectAsset.findFirst({ where: { projectId: tenantId, storageRef }, select: { id: true, status: true } })
      if (!current || current.status !== 'generating') throw new NotFoundException('Generated asset retry is no longer active.')
      return tx.projectAsset.update({
        where: { id: current.id },
        data: {
          status: result.status,
          sourceUrl: result.status === 'generated' ? url : null,
          license: result.source === 'pexels'
            ? 'https://www.pexels.com/license/'
            : result.source === 'pixabay'
              ? 'https://pixabay.com/service/license-summary/'
              : result.source === 'unsplash'
                ? 'https://unsplash.com/license'
                : null,
          attribution: result.source ? result.attribution!.trim().slice(0, 500) : null,
          error: result.status === 'failed' ? error!.trim().slice(0, 1000) : null,
        },
      })
    })
  }

  async sourceStockAsset(
    authorization: string | undefined,
    tenantId: string,
    appIdValue: string,
    prompt: string,
  ) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (!userId) throw new ForbiddenException('Authentication is required.')
    const coreAppId = Number(appIdValue)
    if (!tenantId?.trim() || !Number.isSafeInteger(coreAppId) || coreAppId < 1 || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2000) {
      throw new NotFoundException('Stock image request is invalid.')
    }
    const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, ownerId: userId }, select: { id: true } })
    if (!tenant) throw new NotFoundException('Stock image request is invalid.')
    const app = await prisma.tenantApp.findUnique({ where: { tenantId_coreAppId: { tenantId, coreAppId } }, select: { id: true } })
    if (!app) throw new NotFoundException('Stock image request is invalid.')
    let image: Awaited<ReturnType<typeof sourceStockImage>>
    try {
      image = await sourceStockImage(prompt)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Stock image sourcing is unavailable.'
      const code = message.includes('No stock image provider is configured.') ? 'not_configured' : 'stock_upstream_failed'
      throw new HttpException({ code, message }, 503)
    }
    return {
      base64: image.bytes.toString('base64'),
      mimeType: image.mimeType,
      provider: image.provider,
      attribution: image.attribution,
    }
  }

  async syncWorkspaceFiles(input: { tenantId: string; workspaceId?: string; coreAppId?: number; runId?: string; files: Array<{ path: string; content: string }>; scaffoldFiles?: Array<{ path: string; sha256: string }>; deletePaths?: string[] }) {
    const batchSize = 4
    if (!input.tenantId || !Array.isArray(input.files) || (input.scaffoldFiles !== undefined && !Array.isArray(input.scaffoldFiles)) || (input.deletePaths !== undefined && !Array.isArray(input.deletePaths))) {
      throw new ForbiddenException('Workspace file sync request is invalid.')
    }
    const scaffoldManifest = new Map<string, string>()
    for (const file of input.scaffoldFiles ?? []) {
      if (!file || typeof file.path !== 'string' || !file.path || file.path.startsWith('/') || /^[A-Za-z]:/.test(file.path) || file.path.split(/[\\/]/).some((part) => !part || part === '..') || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(file.sha256)) {
        throw new ForbiddenException('Workspace scaffold manifest contains an invalid entry.')
      }
      scaffoldManifest.set(file.path.replaceAll('\\', '/'), file.sha256.toLowerCase())
    }
    const deletePaths = [...new Set((input.deletePaths ?? []).map((filePath) => {
      if (typeof filePath !== 'string' || !filePath || filePath.startsWith('/') || /^[A-Za-z]:/.test(filePath) || filePath.split(/[\\/]/).some((part) => !part || part === '..')) {
        throw new ForbiddenException('Workspace file deletion contains an invalid path.')
      }
      return filePath.replaceAll('\\', '/')
    }))]
    const textFiles = input.files.filter((file) => !file.content.includes('\0'))
    const activeRun = input.runId
      ? await prisma.run.findFirst({ where: { id: input.runId, projectId: input.tenantId, ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}) } })
      : await prisma.run.findFirst({
        where: { projectId: input.tenantId, ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}), state: { in: ['queued', 'running', 'waiting_for_user', 'stopping', 'paused_no_credits'] } },
        orderBy: { createdAt: 'desc' },
      })
    const latestRun = !input.runId && !activeRun
      ? await prisma.run.findFirst({ where: { projectId: input.tenantId, ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}) }, orderBy: { createdAt: 'desc' }, select: { id: true } })
      : null
    const runId = activeRun?.id ?? latestRun?.id
    const existing = await prisma.projectFile.findMany({
      where: { projectId: input.tenantId, path: { in: textFiles.map((file) => file.path.replaceAll('\\', '/')) } },
      select: { path: true, contentHash: true },
    })
    const priorHashes = new Map(existing.map((file) => [file.path, file.contentHash]))
    const manifestChanges = new Map<string, string>()
    for (let offset = 0; offset < textFiles.length; offset += batchSize) {
      const batch = textFiles.slice(offset, offset + batchSize)
      await Promise.all(batch.map(async (file) => {
        const normalizedPath = file.path.replaceAll('\\', '/')
        const encodedImage = file.content.startsWith('base64:')
        const binary = encodedImage ? Buffer.from(file.content.slice(7), 'base64') : undefined
        const contentHash = createHash('sha256').update(binary ?? file.content).digest('hex')
        if (priorHashes.get(normalizedPath) === contentHash) return
        // Content-addressed blobs are immutable. INSERT .. ON CONFLICT avoids
        // Prisma's read-then-create upsert race when multiple files or gateway
        // sessions submit identical bytes at the same time.
        await prisma.fileBlob.createMany({
          data: [{ hash: contentHash, content: file.content }],
          skipDuplicates: true,
        })
        await prisma.projectFile.upsert({
          where: { projectId_path: { projectId: input.tenantId, path: normalizedPath } },
          update: { contentHash, size: binary?.byteLength ?? Buffer.byteLength(file.content), mime: workspaceFileMime(normalizedPath), storageRef: encodedImage ? contentHash : undefined, inlineContent: file.content, lastRunId: runId },
          create: { projectId: input.tenantId, path: normalizedPath, contentHash, size: binary?.byteLength ?? Buffer.byteLength(file.content), mime: workspaceFileMime(normalizedPath), storageRef: encodedImage ? contentHash : null, inlineContent: file.content, lastRunId: runId },
        })
        const mime = workspaceFileMime(normalizedPath)
        // QA evidence is a workspace file, not a generated merchant asset.
        if (encodedImage && mime?.startsWith('image/') && !/\/\.seltra\/media\/qa-screenshot\.png$/i.test(normalizedPath)) {
          const storageRef = `core:${input.coreAppId ?? 'unknown'}:${normalizedPath}`
          const asset = await prisma.projectAsset.findFirst({ where: { projectId: input.tenantId, storageRef }, select: { id: true } })
          const data = { kind: normalizedPath.includes('/.seltra/media/') ? 'generated_image' : 'image', storageRef }
          if (asset) await prisma.projectAsset.update({ where: { id: asset.id }, data })
          else await prisma.projectAsset.create({ data: { projectId: input.tenantId, ...data } })
        }
        priorHashes.set(normalizedPath, contentHash)
        manifestChanges.set(normalizedPath, contentHash)
      }))
    }
    if (deletePaths.length) {
      const deleted = await prisma.projectFile.deleteMany({ where: { projectId: input.tenantId, path: { in: deletePaths } } })
      if (deleted.count) for (const filePath of deletePaths) manifestChanges.set(filePath, 'deleted')
    }
    const terminal = runId ? await this.runIsTerminal(runId) : true
    if (runId) {
      if (manifestChanges.size && !terminal) {
        await prisma.$transaction(async (tx) => {
          const run = await tx.run.findUnique({ where: { id: runId }, select: { state: true } })
          if (!run || ['completed', 'failed', 'stopped', 'interrupted'].includes(run.state)) return
          const updated = await tx.run.update({
            where: { id: runId },
            data: { lastEventSeq: { increment: 1 }, lastHeartbeatAt: new Date(), phase: 'build' },
            select: { lastEventSeq: true },
          })
          await tx.runEvent.create({ data: {
            runId,
            seq: updated.lastEventSeq,
            type: 'files.persisted',
            phase: 'build',
            agent: 'supervisor',
            payload: { changed: manifestChanges.size, paths: Array.from(manifestChanges.keys()).slice(0, 50) },
          } })
        })
      }
      const files = await prisma.projectFile.findMany({ where: { projectId: input.tenantId }, select: { path: true, contentHash: true } })
      const manifest = new Map(files.map((file) => [file.path.replaceAll('\\', '/'), file.contentHash]))
      for (const [filePath, hash] of scaffoldManifest) if (!manifest.has(filePath)) manifest.set(filePath, hash)
      const apps = await prisma.tenantApp.findMany({ where: { tenantId: input.tenantId }, select: { id: true, coreAppId: true, corePath: true, name: true } })
      for (const app of apps) {
        const root = appManifestRoot(app)
        if (!root) continue
        const prefix = `${root}/`
        const appFiles = Object.fromEntries([...manifest]
          .filter(([filePath]) => filePath.startsWith(prefix))
          .map(([filePath, hash]) => [filePath.slice(prefix.length), hash]))
        if (Object.keys(appFiles).length) {
          await prisma.tenantApp.update({ where: { id: app.id }, data: { appManifest: { coreAppId: app.coreAppId, appName: app.name, files: appFiles, updatedAt: new Date().toISOString() } } })
        }
      }
      const latest = await prisma.projectSnapshot.findFirst({ where: { projectId: input.tenantId, runId }, orderBy: { createdAt: 'desc' }, select: { manifest: true } })
      if (!terminal && (manifestChanges.size || !latest)) {
        await prisma.projectSnapshot.create({
          data: {
            projectId: input.tenantId,
            runId,
            label: manifestChanges.size ? `Workspace sync · ${manifestChanges.size} changed file(s)` : 'Workspace checkpoint',
            kind: 'auto',
            manifest: Object.fromEntries(manifest),
          },
        })
      }
    }
    return { synced: textFiles.length, changed: manifestChanges.size, snapshotted: Boolean(manifestChanges.size && runId && !terminal) }
  }

  async verifyWorkspaceFiles(input: { tenantId: string; files: Array<{ path: string; sha256: string }>; scaffoldFiles?: Array<{ path: string; sha256: string }> }) {
    if (!input.tenantId || !Array.isArray(input.files) || input.files.length > 10_000 || (input.scaffoldFiles && (!Array.isArray(input.scaffoldFiles) || input.scaffoldFiles.length > 10_000))) throw new ForbiddenException('Workspace file listing is invalid.')
    const workspace = new Map<string, string>()
    for (const file of input.files) {
      if (!file || typeof file.path !== 'string' || !file.path || file.path.startsWith('/') || /^[A-Za-z]:/.test(file.path) || file.path.split(/[\\/]/).some((part) => !part || part === '..') || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(file.sha256)) {
        throw new ForbiddenException('Workspace file listing contains an invalid entry.')
      }
      workspace.set(file.path.replaceAll('\\', '/'), file.sha256.toLowerCase())
    }
    const scaffoldManifest = new Map<string, string>()
    for (const file of input.scaffoldFiles ?? []) {
      if (!file || typeof file.path !== 'string' || !file.path || file.path.startsWith('/') || /^[A-Za-z]:/.test(file.path) || file.path.split(/[\\/]/).some((part) => !part || part === '..') || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(file.sha256)) {
        throw new ForbiddenException('Workspace scaffold manifest contains an invalid entry.')
      }
      const normalizedPath = file.path.replaceAll('\\', '/')
      const hash = file.sha256.toLowerCase()
      if (workspace.get(normalizedPath) !== hash) throw new ForbiddenException('Workspace scaffold manifest does not match the workspace listing.')
      scaffoldManifest.set(normalizedPath, hash)
    }
    const [manifestRows, apps, assets] = await Promise.all([
      prisma.projectFile.findMany({ where: { projectId: input.tenantId }, select: { path: true, contentHash: true, inlineContent: true } }),
      prisma.tenantApp.findMany({ where: { tenantId: input.tenantId }, select: { id: true, coreAppId: true, corePath: true, name: true } }),
      prisma.projectAsset.findMany({ where: { projectId: input.tenantId, status: 'generated' }, select: { kind: true, sourceUrl: true } }),
    ])
    const manifest = new Map(manifestRows.map((file) => [file.path.replaceAll('\\', '/'), file.contentHash.toLowerCase()]))
    const validationRows: Array<{ path: string; contentHash: string; inlineContent: string | null }> = manifestRows.map((file) => ({
      path: file.path.replaceAll('\\', '/'),
      contentHash: file.contentHash.toLowerCase(),
      inlineContent: file.inlineContent,
    }))
    for (const [filePath, hash] of scaffoldManifest) {
      if (!manifest.has(filePath)) {
        manifest.set(filePath, hash)
        validationRows.push({ path: filePath, contentHash: hash, inlineContent: null })
      }
    }
    const missing = [...manifest.keys()].filter((path) => !workspace.has(path))
    const NEVER_PERSISTED = /\.(?:ico|woff2?|ttf|otf|eot|mp4|webm|pdf|zip)$/i
    const extra = [...workspace.keys()].filter((path) => !manifest.has(path) && !NEVER_PERSISTED.test(path))
    const changed = [...manifest.keys()].filter((path) => workspace.has(path) && workspace.get(path) !== manifest.get(path))
    const mismatches = [...missing.map((path) => `missing:${path}`), ...extra.map((path) => `extra:${path}`), ...changed.map((path) => `changed:${path}`)]
    const app = apps.at(-1)
    const root = app ? appManifestRoot(app) : undefined
    const appFiles = validationRows.filter((file) => !root || file.path.startsWith(`${root}/`))
    const packageFile = appFiles.find((file) => file.path.endsWith('/package.json') || file.path === 'package.json')
    let packageScriptsValid = false
    try {
      const scripts = JSON.parse(packageFile?.inlineContent ?? '{}').scripts
      packageScriptsValid = typeof scripts?.dev === 'string' && typeof scripts?.build === 'string'
    } catch { packageScriptsValid = false }
    if (!packageScriptsValid && packageFile && scaffoldManifest.get(packageFile.path) === packageFile.contentHash) packageScriptsValid = true
    const routeFiles = appFiles.filter((file) => /(?:^|\/)(?:app|pages)\/(?:.*\/)?(?:page|index)\.[cm]?[jt]sx?$/i.test(file.path))
    const viteEntry = appFiles.find((file) => /(?:^|\/)src\/main\.[jt]sx?$/.test(file.path))
    const viteApp = appFiles.find((file) => /(?:^|\/)src\/App\.[jt]sx?$/.test(file.path))
    const pagesRouted = routeFiles.length > 0 || Boolean(viteEntry?.inlineContent && viteApp?.inlineContent && /(?:from\s+|import\s*)['"]\.\/App['"]/.test(viteEntry.inlineContent))
      || Boolean(viteEntry && viteApp && scaffoldManifest.get(viteEntry.path) === viteEntry.contentHash && scaffoldManifest.get(viteApp.path) === viteApp.contentHash)
    const referencedAssets = appFiles.filter((file) => /(?:^|\/)public\/assets\/[^/]+\.(?:png|jpe?g|webp)$/i.test(file.path))
    const referencedContent = appFiles.map((file) => file.inlineContent ?? '').join('\n')
    const assetsVerified = referencedAssets.every((file) => scaffoldManifest.get(file.path) === file.contentHash || referencedContent.includes(file.path.split('/public/').at(-1) ?? file.path))
      && assets.filter((asset) => asset.kind === 'generated_image').every((asset) => typeof asset.sourceUrl === 'string' && asset.sourceUrl.length > 0)
    const evidence = { verified: mismatches.length === 0 && pagesRouted && packageScriptsValid && assetsVerified, pagesRouted, assetsVerified, packageScriptsValid, mismatches }
    const activeRun = await prisma.run.findFirst({
      where: { projectId: input.tenantId, state: { in: ['queued', 'running', 'waiting_for_user', 'stopping'] } },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    })
    if (activeRun) {
      await prisma.$transaction(async (tx) => {
        const run = await tx.run.findUnique({ where: { id: activeRun.id }, select: { lastEventSeq: true, state: true } })
        if (!run || ['completed', 'failed', 'stopped', 'interrupted'].includes(run.state)) return
        const last = await tx.runEvent.findFirst({ where: { runId: activeRun.id, type: 'manifest.verified' }, orderBy: { seq: 'desc' }, select: { payload: true } })
        const prev = last?.payload as { verified?: boolean; mismatches?: string[] } | null
        if (prev && prev.verified === evidence.verified && JSON.stringify(prev.mismatches ?? []) === JSON.stringify(evidence.mismatches)) {
          await tx.run.update({ where: { id: activeRun.id }, data: { lastHeartbeatAt: new Date() } })
          return
        }
        const updated = await tx.run.update({ where: { id: activeRun.id }, data: { lastEventSeq: { increment: 1 }, lastHeartbeatAt: new Date() }, select: { lastEventSeq: true } })
        await tx.runEvent.create({ data: { runId: activeRun.id, seq: updated.lastEventSeq, type: 'manifest.verified', phase: 'verifying', agent: 'supervisor', payload: evidence } })
      })
    } else {
      console.warn(JSON.stringify({ event: 'manifest_verify_no_active_run', tenantId: input.tenantId }))
    }
    return { ...evidence, workspaceFiles: workspace.size, manifestFiles: manifest.size }
  }

  async entitlement(tenantId: string) {
    const tenant = await this.findTenantSession(tenantId)
    if (!tenant) return { active: false, reason: 'workspace_not_found' }
    if (!tenant.ownerId) return { active: false, reason: 'workspace_owner_missing' }
    if (tenant.owner?.deletedAt) return { active: false, reason: 'account_inactive' }
    const plan = tenant.owner?.plan ?? 'free'
    const [account, engineApiKey] = await Promise.all([
      this.credits.getAccountSnapshot(tenant.ownerId, plan),
      provisionEngineKey(tenantId),
    ])
    const used = Math.max(0, account.windowAllowance - Math.min(account.balance, account.windowAllowance))
    const exhausted = account.balance <= 0
    return { active: tenant.status === 'active', reason: exhausted ? 'credits_exhausted' : tenant.status !== 'active' ? 'workspace_inactive' : undefined, tenantId, creditWorkspaceId: tenant.ownerId, userId: tenant.ownerId, coreWorkspaceKey: tenant.coreWorkspaceKey, storeSlug: tenant.slug, email: tenant.owner?.email ?? '', plan, engineApiKey, credits: { used, limit: account.windowAllowance, balance: account.balance, resetsAt: nextUtcCreditReset().toISOString() } }
  }

  async reserveCoreUsage(input: {
    reservationId: string
    tenantId: string
    workspaceId: string
    userId: string
    runId: string
    role: ModelRole
    maxTokensIn: number
    maxTokensOut: number
  }) {
    const tenant = await prisma.tenant.findFirst({
      where: { id: input.tenantId, ownerId: input.userId },
      select: { id: true, ownerId: true, status: true, creditWorkspaceId: true, coreWorkspaceKey: true, owner: { select: { deletedAt: true } } },
    })
    if (!tenant || !tenant.ownerId) throw new UnauthorizedException('Workspace ownership could not be verified.')
    if (tenant.owner?.deletedAt || tenant.status !== 'active') throw new ForbiddenException('Workspace access is inactive.')
    const validWorkspaceIds = new Set([tenant.id, tenant.ownerId, tenant.creditWorkspaceId, tenant.coreWorkspaceKey].filter((value): value is string => Boolean(value)))
    if (!validWorkspaceIds.has(input.workspaceId)) throw new UnauthorizedException('The reported credit account does not match the authenticated user.')
    const reservation = await this.credits.reserveCoreUsage({
      reservationId: input.reservationId,
      userId: tenant.ownerId,
      projectId: tenant.id,
      runId: input.runId,
      role: input.role,
      maxTokensIn: input.maxTokensIn,
      maxTokensOut: input.maxTokensOut,
    })
    return { ...reservation, active: reservation.balance > 0 }
  }

  async settleCoreUsage(input: {
    reservationId: string
    tenantId: string
    workspaceId: string
    userId: string
    role: ModelRole
    tokensIn: number
    tokensOut: number
    cachedTokensIn?: number
    ok: boolean
  }) {
    const tenant = await prisma.tenant.findFirst({
      where: { id: input.tenantId, ownerId: input.userId },
      select: { id: true, ownerId: true, creditWorkspaceId: true, coreWorkspaceKey: true },
    })
    if (!tenant || !tenant.ownerId) throw new UnauthorizedException('Workspace ownership could not be verified.')
    const validWorkspaceIds = new Set([tenant.id, tenant.ownerId, tenant.creditWorkspaceId, tenant.coreWorkspaceKey].filter((value): value is string => Boolean(value)))
    if (!validWorkspaceIds.has(input.workspaceId)) throw new UnauthorizedException('The reported credit account does not match the authenticated user.')
    return this.credits.settleCoreUsage({
      reservationId: input.reservationId,
      userId: tenant.ownerId,
      projectId: tenant.id,
      role: input.role,
      tokensIn: input.tokensIn,
      tokensOut: input.tokensOut,
      cachedTokensIn: input.cachedTokensIn,
      ok: input.ok,
    })
  }

  private async ownedCreditTenant(input: { tenantId: string; workspaceId: string; userId: string }) {
    const tenant = await prisma.tenant.findFirst({
      where: { id: input.tenantId, ownerId: input.userId },
      select: { id: true, ownerId: true, status: true, creditWorkspaceId: true, coreWorkspaceKey: true, owner: { select: { deletedAt: true } } },
    })
    if (!tenant || !tenant.ownerId) throw new UnauthorizedException('Workspace ownership could not be verified.')
    if (tenant.owner?.deletedAt || tenant.status !== 'active') throw new ForbiddenException('Workspace access is inactive.')
    const validWorkspaceIds = new Set([tenant.id, tenant.ownerId, tenant.creditWorkspaceId, tenant.coreWorkspaceKey].filter((value): value is string => Boolean(value)))
    if (!validWorkspaceIds.has(input.workspaceId)) throw new UnauthorizedException('The reported credit account does not match the authenticated user.')
    return { id: tenant.id, ownerId: tenant.ownerId }
  }

  async reserveRunBudget(input: { reservationId: string; tenantId: string; workspaceId: string; userId: string; runId: string; requestedCredits: number }) {
    const tenant = await this.ownedCreditTenant(input)
    return this.credits.reserveRunBudget({ reservationId: input.reservationId, userId: tenant.ownerId, projectId: tenant.id, runId: input.runId, requestedCredits: input.requestedCredits })
  }

  async settleRunBudget(input: { reservationId: string; tenantId: string; workspaceId: string; userId: string; items: Array<{ role: ModelRole; calls: number; tokensIn: number; tokensOut: number; cachedTokensIn?: number }> }) {
    // A merchant can delete a project while its build is still running. The hold was taken for that user, so it
    // is still settled (and the unused credits returned) once the project is gone, instead of failing until the
    // hold expires on its own.
    const stillThere = await prisma.tenant.findFirst({ where: { id: input.tenantId, ownerId: input.userId }, select: { id: true } })
    if (!stillThere) return this.credits.settleRunBudget({ reservationId: input.reservationId, userId: input.userId, projectId: input.tenantId, items: input.items, projectDeleted: true })
    const tenant = await this.ownedCreditTenant(input)
    return this.credits.settleRunBudget({ reservationId: input.reservationId, userId: tenant.ownerId, projectId: tenant.id, items: input.items })
  }

  async reportUsage(input: { tenantId: string; workspaceId?: string; userId: string; runId?: string; role?: string; tokens?: number; tokensIn?: number; tokensOut?: number; ok: boolean }) {
    const tenant = await prisma.tenant.findFirst({
      where: { id: input.tenantId, ownerId: input.userId },
      select: { id: true, ownerId: true, creditWorkspaceId: true, coreWorkspaceKey: true },
    })
    if (!tenant) throw new UnauthorizedException('Workspace ownership could not be verified.')
    // Meter actual model usage in weighted tokens. The account owns the budget,
    // so every project draws from the same user balance.
    if (input.ok) {
      const role = input.role && ['reasoning', 'default', 'fast', 'vision', 'image'].includes(input.role)
        ? input.role as 'reasoning' | 'default' | 'fast' | 'vision' | 'image'
        : 'default'
      const reportedWorkspaceIds = new Set([
        tenant.id,
        tenant.ownerId,
        tenant.creditWorkspaceId,
        tenant.coreWorkspaceKey,
      ].filter((value): value is string => Boolean(value)))
      if (input.workspaceId && !reportedWorkspaceIds.has(input.workspaceId)) {
        throw new UnauthorizedException('The reported credit account does not match the authenticated user.')
      }
      await this.credits.commitUsage({
        userId: input.userId,
        projectId: tenant.id,
        runId: input.runId,
        role,
        tokensIn: Math.max(0, input.tokensIn ?? input.tokens ?? 0),
        tokensOut: Math.max(0, input.tokensOut ?? 0),
        reason: 'core_model_call',
      })
    }
    return { recorded: true }
  }
}
