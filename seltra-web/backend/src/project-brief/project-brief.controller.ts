import { Body, Controller, NotFoundException, Post, UseGuards } from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import { Allow, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator'
import { CoreServiceGuard } from '../core-internal/core-service.guard'
import { prisma } from '../db'
import { ProjectBriefService } from './project-brief.service'

class BriefAppDto {
  @IsString() @MaxLength(200) userId!: string
  @IsString() @Matches(/^[A-Za-z0-9]{8,128}$/) workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
}
class BriefGetDto extends BriefAppDto {
  @IsOptional() @IsInt() @Min(1) version?: number
}
class BriefPatchDto extends BriefAppDto {
  @IsInt() @Min(0) baseVersion!: number
  // Validated field by field in brief.schema (unknown keys are refused there).
  @Allow() patch!: unknown
  @IsIn(['merchant', 'seltra']) by!: 'merchant' | 'seltra'
  @IsOptional() @IsIn(['chat', 'plan', 'build']) originMode?: 'chat' | 'plan' | 'build'
  @IsOptional() @IsString() @MaxLength(4000) originRequest?: string
}
class BriefChooseDto extends BriefAppDto {
  @IsInt() @Min(1) baseVersion!: number
  @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/) directionId!: string
  @IsIn(['merchant', 'seltra']) by!: 'merchant' | 'seltra'
}
class BriefVersionDto extends BriefAppDto {
  @IsInt() @Min(1) version!: number
}
class BriefImportDto extends BriefAppDto {
  @Allow() file!: unknown
}

/**
 * Core → Backend brief RPC. Core's gateway authenticates the merchant and passes their identity; the app is
 * resolved from (owner, workspace, Core app id), the same way publishing resolves it, so one merchant can
 * never reach another merchant's brief.
 */
@ApiExcludeController()
@UseGuards(CoreServiceGuard)
@Controller('internal/core/brief')
export class ProjectBriefInternalController {
  constructor(private readonly briefs: ProjectBriefService) {}

  @Post('get')
  async get(@Body() body: BriefGetDto) {
    // A new project is planned before its first build registers it: until then it simply has no plan.
    const appId = await appFor(body, { register: false })
    return { brief: appId ? await this.briefs.get(appId, body.version) : null }
  }

  @Post('patch')
  async patch(@Body() body: BriefPatchDto) {
    const origin = body.originMode ? { mode: body.originMode, request: body.originRequest ?? '' } : undefined
    return { brief: await this.briefs.patch(await appFor(body), { baseVersion: body.baseVersion, patch: body.patch, by: body.by, ...(origin ? { origin } : {}) }) }
  }

  @Post('choose-direction')
  async choose(@Body() body: BriefChooseDto) {
    return { brief: await this.briefs.chooseDirection(await appFor(body), { baseVersion: body.baseVersion, directionId: body.directionId, by: body.by }) }
  }

  @Post('approve')
  async approve(@Body() body: BriefVersionDto) {
    return { brief: await this.briefs.approve(await appFor(body), { version: body.version, by: body.userId }) }
  }

  @Post('handoff')
  async handoff(@Body() body: BriefVersionDto) {
    return this.briefs.handoff(await appFor(body), body.version)
  }

  @Post('import')
  async import(@Body() body: BriefImportDto) {
    return this.briefs.importIfMissing(await appFor(body), body.file)
  }
}

async function appFor(body: BriefAppDto): Promise<string>
async function appFor(body: BriefAppDto, options: { register: false }): Promise<string | null>
/**
 * The app's id for this merchant's workspace. Plan runs before the first build registers a new project, so a write
 * registers it as a draft (the same row the build's own sync later fills in); a read of an unregistered app is empty.
 */
async function appFor(body: BriefAppDto, options: { register: boolean } = { register: true }): Promise<string | null> {
  const tenant = await prisma.tenant.findFirst({ where: { ownerId: body.userId, coreWorkspaceKey: body.workspaceKey }, select: { id: true, name: true } })
  if (!tenant) throw new NotFoundException({ code: 'APP_NOT_FOUND', message: 'This project could not be found.' })
  const key = { tenantId_coreAppId: { tenantId: tenant.id, coreAppId: body.coreAppId } }
  const app = await prisma.tenantApp.findUnique({ where: key, select: { id: true } })
  if (app) return app.id
  if (!options.register) return null
  const created = await prisma.tenantApp.upsert({
    where: key,
    create: { tenantId: tenant.id, coreAppId: body.coreAppId, name: tenant.name || 'New project', status: 'draft' },
    update: {},
    select: { id: true },
  })
  return created.id
}
