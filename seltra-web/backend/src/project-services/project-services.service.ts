import { Injectable, Logger } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { ProjectCapabilities, connectorsFor, isSafeToProvision, needsProjectDatabase, normalizeCapabilities, resolveCapabilities } from './capabilities'
import { DataService } from './data.service'
import { ProjectServicesUnavailableError } from './project-data.db'
import { ProvisioningService, normalizeOrigin } from './provisioning.service'

export type ServicesStatus = 'NOT_REQUIRED' | 'PENDING' | 'PROVISIONING' | 'READY' | 'FAILED'

export interface DeployConfig {
  required: boolean
  ready: boolean
  /** Public, browser-safe build variables only. Never a secret or database credential. */
  env: Record<string, string>
  errorCode?: string
  message?: string
}

@Injectable()
export class ProjectServicesService {
  private readonly logger = new Logger('ProjectServices')
  constructor(private readonly provisioning: ProvisioningService, private readonly data: DataService) {}

  /** Stage 3: derive + persist the capability declaration BEFORE building. Cheap, no external calls. */
  async declare(tenantAppId: string, input: { prompt?: string; plannerManifest?: unknown }): Promise<ProjectCapabilities> {
    const app = await prisma.tenantApp.findUnique({ where: { id: tenantAppId }, select: { capabilities: true, capabilitiesVersion: true } })
    if (!app) throw new ProjectServicesUnavailableError('APP_NOT_FOUND', 'App not found.')
    const resolved = input.prompt || input.plannerManifest
      ? resolveCapabilities(input.prompt ?? '', input.plannerManifest)
      : normalizeCapabilities(app.capabilities, 'planner')
    const status: ServicesStatus = needsProjectDatabase(resolved) ? 'PENDING' : 'NOT_REQUIRED'
    const previous = app.capabilities ? normalizeCapabilities(app.capabilities, 'planner') : null
    const changed = !previous || JSON.stringify(previous) !== JSON.stringify(resolved)
    if (changed) {
      await prisma.tenantApp.update({
        where: { id: tenantAppId },
        data: {
          capabilities: resolved as unknown as Prisma.InputJsonObject,
          capabilitiesVersion: { increment: 1 },
          // Never downgrade an already-READY mirror just because the declaration was re-derived.
          ...(status === 'NOT_REQUIRED' ? { servicesStatus: 'NOT_REQUIRED', servicesErrorCode: null } : {}),
        },
      })
      if (status === 'PENDING') await prisma.tenantApp.updateMany({ where: { id: tenantAppId, servicesStatus: 'NOT_REQUIRED' }, data: { servicesStatus: 'PENDING' } })
    }
    return resolved
  }

  /** Stage 6: provision exactly what the manifest requires. Idempotent; failures are recorded and retryable. */
  async provision(tenantAppId: string, opts: { planApproved: boolean }): Promise<DeployConfig> {
    const app = await prisma.tenantApp.findUnique({ where: { id: tenantAppId }, include: { tenant: { select: { id: true, slug: true } } } })
    if (!app) throw new ProjectServicesUnavailableError('APP_NOT_FOUND', 'App not found.')
    const capabilities = normalizeCapabilities(app.capabilities, 'planner')
    if (!needsProjectDatabase(capabilities)) return { required: false, ready: true, env: {} }
    if (!isSafeToProvision(capabilities, opts.planApproved)) {
      return { required: true, ready: false, env: {}, errorCode: 'AWAITING_APPROVAL', message: capabilities.clarification ?? 'Approve the plan to set up project services.' }
    }
    if (!this.provisioning.configured) return this.fail(tenantAppId, 'PROJECT_DATA_NOT_CONFIGURED', 'Project data service is not configured on this environment.')
    await prisma.tenantApp.update({ where: { id: tenantAppId }, data: { servicesStatus: 'PROVISIONING', servicesErrorCode: null } })
    try {
      const project = await this.provisioning.ensureProvisioned({
        tenantId: app.tenantId, appId: app.id, capabilities,
        origins: this.originsFor({ slug: app.tenant.slug, publishedUrl: app.publishedUrl, deploymentUrl: app.deploymentUrl, previewUrl: app.previewUrl }),
      })
      await prisma.tenantApp.update({ where: { id: tenantAppId }, data: { servicesStatus: 'READY', servicesErrorCode: null } })
      if (app.previewUrl) await this.provisioning.setPreviewOrigin(app.id, new URL(app.previewUrl).origin).catch(() => undefined)
      return { required: true, ready: true, env: this.provisioning.publicConfig(project) }
    } catch (error) {
      const code = error instanceof ProjectServicesUnavailableError ? error.code : 'PROVISIONING_FAILED'
      return this.fail(tenantAppId, code, 'Project services could not be set up. You can retry safely.')
    }
  }

  /**
   * Gate used before a deployment is allowed to proceed: an app that declares services must never be reported live
   * while those services are missing.
   */
  async deployConfig(tenantAppId: string): Promise<DeployConfig> {
    const app = await prisma.tenantApp.findUnique({ where: { id: tenantAppId }, select: { capabilities: true, blueprintApprovedAt: true } })
    if (!app) return { required: false, ready: false, env: {}, errorCode: 'APP_NOT_FOUND', message: 'App not found.' }
    const capabilities = normalizeCapabilities(app.capabilities, 'planner')
    if (!needsProjectDatabase(capabilities)) return { required: false, ready: true, env: {} }
    return this.provision(tenantAppId, { planApproved: Boolean(app.blueprintApprovedAt) })
  }

  async addOriginsForApp(tenantAppId: string) {
    if (!this.provisioning.configured) return
    const app = await prisma.tenantApp.findUnique({ where: { id: tenantAppId }, include: { tenant: { select: { slug: true } } } })
    if (!app || app.servicesStatus !== 'READY') return
    await this.provisioning.addOrigins(app.id, this.originsFor({ slug: app.tenant.slug, publishedUrl: app.publishedUrl, deploymentUrl: app.deploymentUrl, previewUrl: app.previewUrl }))
    if (app.previewUrl) await this.provisioning.setPreviewOrigin(app.id, new URL(app.previewUrl).origin).catch(() => undefined)
  }

  /** Merchant-facing summary (dashboard "Connectors"). Contains no key, URL secret or credential. */
  async merchantStatus(tenantId: string) {
    const apps = await prisma.tenantApp.findMany({ where: { tenantId }, select: { id: true, name: true, capabilities: true, servicesStatus: true, servicesErrorCode: true }, orderBy: { createdAt: 'desc' } })
    const out = []
    for (const app of apps) {
      const capabilities = normalizeCapabilities(app.capabilities, 'planner')
      const stats = app.servicesStatus === 'READY' && this.provisioning.configured ? await this.data.stats(app.id).catch(() => null) : null
      out.push({
        appId: app.id, name: app.name, applicationType: capabilities.applicationType,
        servicesStatus: app.servicesStatus, errorCode: app.servicesErrorCode,
        connectors: connectorsFor(capabilities),
        collections: stats?.collections ?? [], users: stats?.users ?? 0, usage30d: stats?.usage30d ?? null,
        clarification: capabilities.confidence === 'low' ? capabilities.clarification ?? null : null,
      })
    }
    return out
  }

  private async fail(tenantAppId: string, code: string, message: string): Promise<DeployConfig> {
    await prisma.tenantApp.update({ where: { id: tenantAppId }, data: { servicesStatus: 'FAILED', servicesErrorCode: code } }).catch(() => undefined)
    this.logger.warn(JSON.stringify({ event: 'project_services_failed', tenantAppId, code }))
    return { required: true, ready: false, env: {}, errorCode: code, message }
  }

  private originsFor(app: { slug: string; publishedUrl?: string | null; deploymentUrl?: string | null; previewUrl?: string | null }): string[] {
    const root = process.env.PUBLISH_ROOT_DOMAIN || 'seltra.co'
    const raw = [`https://${app.slug}.${root}`, app.publishedUrl, app.deploymentUrl, app.previewUrl]
    return raw.filter((v): v is string => Boolean(v)).map((v) => normalizeOrigin(/^https?:\/\//i.test(v) ? v : `https://${v}`)).filter((v): v is string => Boolean(v))
  }
}
