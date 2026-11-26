// Merchant dashboard API for project services (Connectors status, submissions, retry). Authorises the exact tenant.
import { Controller, Get, Headers, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { ApiExcludeController } from '@nestjs/swagger'
import { prisma } from '../db'
import { resolveUserIdFromAuthorization } from '../auth/resolve-user'
import { normalizeCapabilities } from './capabilities'
import { DataService } from './data.service'
import { ProjectServicesService } from './project-services.service'
import { ProvisioningService } from './provisioning.service'
import { ServiceError } from './service-error'

@ApiExcludeController()
@Controller('seltra/store/:storeId/project-services')
export class MerchantServicesController {
  constructor(
    private readonly jwt: JwtService,
    private readonly services: ProjectServicesService,
    private readonly provisioning: ProvisioningService,
    private readonly data: DataService,
  ) {}

  @Get()
  async status(@Param('storeId') storeId: string, @Headers('authorization') auth?: string) {
    const tenant = await this.owner(storeId, auth)
    return { configured: this.provisioning.configured, apps: await this.services.merchantStatus(tenant.id) }
  }

  /** Safe to call repeatedly: provisioning is idempotent. */
  @Post(':appId/provision') @HttpCode(200)
  async retry(@Param('storeId') storeId: string, @Param('appId') appId: string, @Headers('authorization') auth?: string) {
    const tenant = await this.owner(storeId, auth)
    await this.app(tenant.id, appId)
    const result = await this.services.provision(appId, { planApproved: true })
    return { ready: result.ready, errorCode: result.errorCode ?? null, message: result.message ?? null }
  }

  /** Merchant view of what visitors submitted (e.g. contact form leads). Read-only, paginated, tenant-checked. */
  @Get(':appId/collections/:name/records')
  async records(@Param('storeId') storeId: string, @Param('appId') appId: string, @Param('name') name: string, @Query('cursor') cursor?: string, @Query('limit') limit?: string, @Headers('authorization') auth?: string) {
    const tenant = await this.owner(storeId, auth)
    const app = await this.app(tenant.id, appId)
    if (app.servicesStatus !== 'READY') throw new ServiceError(409, 'SERVICES_NOT_READY', 'Project services are not ready.')
    const project = await this.provisioning.get(app.id)
    if (!project || project.tenantId !== tenant.id) throw new NotFoundException('Project not found')
    return this.data.list(project, name, { kind: 'merchant' }, { limit: limit ? Number(limit) : undefined, cursor })
  }

  private async owner(storeId: string, authorization?: string) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt, true)
    const tenant = await prisma.tenant.findFirst({ where: { OR: [{ id: storeId }, { slug: storeId }], ownerId: userId! }, select: { id: true } })
    if (!tenant) throw new NotFoundException('Store not found')
    return tenant
  }

  private async app(tenantId: string, appId: string) {
    const app = await prisma.tenantApp.findFirst({ where: { id: appId, tenantId }, select: { id: true, servicesStatus: true, capabilities: true } })
    if (!app) throw new NotFoundException('App not found')
    if (!normalizeCapabilities(app.capabilities, 'planner').data.required && !normalizeCapabilities(app.capabilities, 'planner').authentication.required) {
      throw new ServiceError(409, 'SERVICES_NOT_REQUIRED', 'This app does not use project services.')
    }
    return app
  }
}
