//seltra-web/backend/src/core-internal/core-internal.controller.ts
import { BadRequestException, Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common'
import { Transform, Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator'
import { ApiExcludeController } from '@nestjs/swagger'
import { BuilderService } from '../builder/builder.service'
import { CoreServiceGuard } from './core-service.guard'
import { PublishService } from '../publish/publish.service'
import { RunService } from '../build/run.service'
import { DeploymentKind, DeploymentStatus, PublishWorkspaceStatus } from '@prisma/client'
import { prisma } from '../db'
import { ProjectServicesService } from '../project-services/project-services.service'
import { ProductsService } from '../store/products.service'

class CoreUsageDto {
  @IsString() tenantId!: string
  @IsString() workspaceId!: string
  @IsString() userId!: string
  @IsString() role!: string
  @IsString() model!: string
  @IsOptional() @IsInt() @Min(0) tokens?: number
  @IsOptional() @IsInt() @Min(0) tokensIn?: number
  @IsOptional() @IsInt() @Min(0) tokensOut?: number
  @IsBoolean() cached!: boolean
  @IsBoolean() ok!: boolean
  @IsString() runId!: string
}

class CoreUsageReservationDto {
  @IsUUID() reservationId!: string
  @IsString() tenantId!: string
  @IsString() workspaceId!: string
  @IsString() userId!: string
  @IsString() runId!: string
  @IsIn(['reasoning', 'default', 'fast', 'vision', 'image']) role!: 'reasoning' | 'default' | 'fast' | 'vision' | 'image'
  @IsInt() @Min(0) @Max(2_000_000) maxTokensIn!: number
  @IsInt() @Min(0) @Max(2_000_000) maxTokensOut!: number
}

class CoreUsageSettlementDto {
  @IsUUID() reservationId!: string
  @IsString() tenantId!: string
  @IsString() workspaceId!: string
  @IsString() userId!: string
  @IsIn(['reasoning', 'default', 'fast', 'vision', 'image']) role!: 'reasoning' | 'default' | 'fast' | 'vision' | 'image'
  @IsInt() @Min(0) @Max(2_000_000) tokensIn!: number
  @IsInt() @Min(0) @Max(2_000_000) tokensOut!: number
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000) cachedTokensIn?: number
  @IsBoolean() ok!: boolean
}

class RunBudgetReserveDto {
  @IsUUID() reservationId!: string
  @IsString() tenantId!: string
  @IsString() workspaceId!: string
  @IsString() userId!: string
  @IsString() runId!: string
  @IsInt() @Min(1) @Max(200_000) requestedCredits!: number
}

class RunUsageItemDto {
  @IsIn(['reasoning', 'default', 'fast', 'vision', 'image']) role!: 'reasoning' | 'default' | 'fast' | 'vision' | 'image'
  @IsInt() @Min(0) calls!: number
  @IsInt() @Min(0) tokensIn!: number
  @IsInt() @Min(0) tokensOut!: number
  @IsOptional() @IsInt() @Min(0) cachedTokensIn?: number
}

class RunBudgetSettleDto {
  @IsUUID() reservationId!: string
  @IsString() tenantId!: string
  @IsString() workspaceId!: string
  @IsString() userId!: string
  @Type(() => RunUsageItemDto) @ValidateNested({ each: true }) @IsArray() items!: RunUsageItemDto[]
}

class WsTicketDto {
  @IsString() ticket!: string
}

class PublishBeginDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
  @IsOptional() @IsEnum(DeploymentKind) kind?: DeploymentKind
  @IsOptional() @IsString() rollbackSourceId?: string
  @IsString() @MaxLength(200) idempotencyKey!: string
  @IsOptional() @IsBoolean() confirmReplaceLegacy?: boolean
}

class ProjectServicesConfigDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
}

class CatalogSyncDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsArray() @ArrayMaxSize(200) products!: unknown[]
}

class PublishActiveRunDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
}

class PublishQueueClaimDto {
  @IsString() workerId!: string
  @IsInt() @Min(30) leaseSeconds!: number
  @IsInt() @Min(1) maxConcurrent!: number
}

class PublishQueueLeaseDto {
  @IsString() deploymentId!: string
  @IsString() workerId!: string
  @IsString() leaseToken!: string
  @IsOptional() @IsInt() @Min(5) leaseSeconds?: number
  @IsOptional() @IsInt() @Min(5) retryAfterSeconds?: number
}

class PublishQueueBudgetDto {
  @IsString() deploymentId!: string
  @IsString() workerId!: string
  @IsString() leaseToken!: string
}

class UnexpectedProviderDeploymentDto {
  @IsString() projectId!: string
  @IsString() deploymentId!: string
  @IsOptional() @IsString() readyState?: string
  @IsOptional() @IsString() url?: string
  @IsOptional() @IsString() sourceSha?: string
  @IsOptional() @IsString() reconciliationStatus?: string
}

class PublishProjectDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
  @IsString() projectId!: string
  @IsString() projectName!: string
}

class PublishUserAppDto {
  @IsString() userId!: string
  @IsString() appId!: string
  // A merchant with several projects has an app numbered 1 in each; the workspace says which one is meant.
  @IsOptional() @IsString() workspaceKey?: string
  @IsOptional() @IsInt() @Min(1) limit?: number
  @IsOptional() @IsString() cursor?: string
}

class PublishUserDeploymentDto {
  @IsString() userId!: string
  @IsString() deploymentId!: string
  @IsOptional() @IsInt() @Min(0) sinceSeq?: number
}

class PublishProgressDto {
  @IsString() deploymentId!: string
  @IsInt() @Min(1) seq!: number
  @IsEnum(DeploymentStatus) status!: DeploymentStatus
  @IsOptional() @IsString() @MaxLength(500) message?: string
  @IsOptional() @IsObject() patch?: Record<string, unknown>
  @IsOptional() @IsString() workerId?: string
  @IsOptional() @IsString() leaseToken?: string
}

class PublishMigrationBeginDto {
  @IsUUID() tenantAppId!: string
  @IsString() @Matches(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/) slug!: string
  @IsString() @Matches(/^[a-f0-9]{40,64}$/i) sourceSha!: string
  @IsString() @MaxLength(200) idempotencyKey!: string
}

class PublishRetainedArtifactsDto {
  @IsUUID() tenantAppId!: string
  @IsOptional() @IsInt() @Min(1) @Max(20) keep?: number
}

class PublishFinishDto {
  @IsString() deploymentId!: string
  @IsIn(['LIVE', 'FAILED']) outcome!: 'LIVE' | 'FAILED'
  @IsOptional() @IsString() errorCode?: string
  @IsOptional() @IsString() errorMessage?: string
  @IsOptional() @IsString() buildLogTail?: string
  @IsOptional() @IsString() workerId?: string
  @IsOptional() @IsString() leaseToken?: string
}

class PublishUnpublishDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
  @IsString() @MaxLength(200) idempotencyKey!: string
}

class PublishRenameDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
  @IsString() @MaxLength(63) newSlug!: string
}

class GithubPushResultDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
  @IsOptional() @IsString() sha?: string
  @IsIn(['COMPLETE', 'INTERRUPTED']) kind!: 'COMPLETE' | 'INTERRUPTED'
  @IsOptional() @IsString() error?: string
}

class PublishRepositoryDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
  @IsOptional() @IsString() githubRepoId?: string
  @IsOptional() @IsString() githubRepoFullName?: string
  @IsOptional() @IsIn(['public', 'private']) githubRepoVisibility?: 'public' | 'private'
  @IsOptional() @IsString() githubDefaultBranch?: string
}

/** What Core knows about an app it is saving, so the Backend can record an app the page never got to register. */
class RegisterAppDto {
  @IsString() @MaxLength(200) name!: string
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9._-]{1,120}$/) corePath?: string
}

class RepositoryInfoDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
  @IsOptional() @ValidateNested() @Type(() => RegisterAppDto) register?: RegisterAppDto
}

class EditLeaseDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
  @IsString() @MaxLength(128) holderSessionId!: string
  @IsOptional() @IsInt() @Min(30) ttlSeconds?: number
}

class WorkspacePublishStateDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsInt() @Min(1) coreAppId!: number
  @IsEnum(PublishWorkspaceStatus) workspaceStatus!: PublishWorkspaceStatus
  @IsOptional() @IsDateString() snapshotAt?: string
}

class WorkspacePersistenceIdentityDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsString() @MaxLength(128) operationId!: string
}

class RunEvidenceDto {
  @IsString() userId!: string
  @IsString() workspaceKey!: string
  @IsUUID() runId!: string
  @IsInt() @Min(1) coreAppId!: number
  @IsObject() build!: { executed: boolean; exitCode: number; durationMs: number; command: string }
  @IsObject() manifest!: { verified: boolean; pagesRouted: boolean; assetsVerified: boolean; packageScriptsValid: boolean; mismatches: string[] }
  @IsObject() browserQa!: Record<string, unknown>
  @IsArray() files!: Array<{ path: string; bytes: number; sha256: string }>
}

class WorkspacePersistenceBeginDto extends WorkspacePersistenceIdentityDto {
  @IsString() @MaxLength(32) reason!: string
}

class WorkspacePersistenceLatestDto {
  @IsString() workspaceKey!: string
}

export class WorkspacePersistenceTransitionDto extends WorkspacePersistenceIdentityDto {
  @IsIn(['SOURCE_VERIFIED', 'SNAPSHOT_VERIFIED', 'SAFE_TO_DESTROY', 'DEGRADED']) status!: 'SOURCE_VERIFIED' | 'SNAPSHOT_VERIFIED' | 'SAFE_TO_DESTROY' | 'DEGRADED'
  @IsOptional() @IsObject() githubRevisions?: Record<string, string>
  @IsOptional() @IsString() snapshotVersion?: string
  @IsOptional() @IsString() manifestKey?: string
  @IsOptional() @IsString() bundleKey?: string
  @IsOptional() @IsString() bundleSha256?: string
  @IsOptional() @Transform(({ value }) => (value == null ? undefined : String(value))) @IsString() errorCode?: string
}

@ApiExcludeController()
@UseGuards(CoreServiceGuard)
@Controller('internal/core')
export class CoreInternalController {
  constructor(private readonly builder: BuilderService, private readonly publish: PublishService, private readonly runs: RunService, private readonly projectServices: ProjectServicesService, private readonly products: ProductsService) {}

  @Get('entitlement/:tenantId')
  entitlement(@Param('tenantId') tenantId: string) {
    return this.builder.entitlement(tenantId)
  }

  @Post('workspaces/active')
  async activeCoreWorkspaces() {
    const tenants = await prisma.tenant.findMany({
      where: { coreWorkspaceKey: { not: null } },
      select: { coreWorkspaceKey: true },
    })
    return { workspaceKeys: tenants.map((tenant) => tenant.coreWorkspaceKey).filter((key): key is string => Boolean(key)) }
  }

  @Post('workspace-cleanup/pending')
  async pendingWorkspaceCleanup(@Body() body: { projectId?: unknown; workspaceKey?: unknown }) {
    if (typeof body.projectId !== 'string' || typeof body.workspaceKey !== 'string' || !/^[a-f0-9]{12,128}$/i.test(body.workspaceKey)) {
      throw new BadRequestException('Invalid workspace cleanup request.')
    }
    return prisma.workspaceCleanup.upsert({
      where: { workspaceKey: body.workspaceKey },
      create: { projectId: body.projectId, workspaceKey: body.workspaceKey, nextAttemptAt: new Date() },
      update: { projectId: body.projectId, nextAttemptAt: new Date() },
    })
  }

  @Post('usage')
  usage(@Body() body: CoreUsageDto) {
    return this.builder.reportUsage(body)
  }

  @Post('usage/reserve')
  reserveUsage(@Body() body: CoreUsageReservationDto) {
    return this.builder.reserveCoreUsage(body)
  }

  @Post('usage/run/reserve')
  reserveRunBudget(@Body() body: RunBudgetReserveDto) {
    return this.builder.reserveRunBudget(body)
  }

  @Post('usage/run/settle')
  settleRunBudget(@Body() body: RunBudgetSettleDto) {
    return this.builder.settleRunBudget(body)
  }

  @Post('usage/settle')
  settleUsage(@Body() body: CoreUsageSettlementDto) {
    return this.builder.settleCoreUsage(body)
  }

  @Post('ws-ticket/redeem')
  redeemWsTicket(@Body() body: WsTicketDto) {
    return this.builder.redeemWsTicket(body.ticket)
  }

  /**
   * Deploy-time configuration for the app's declared services. Returns ONLY browser-safe public variables
   * (service URL, app id, publishable key). The orchestrator must refuse to deploy when `required && !ready`.
   */
  @Post('publish/services-config')
  async projectServicesDeployConfig(@Body() body: ProjectServicesConfigDto) {
    const tenant = await prisma.tenant.findFirst({ where: { ownerId: body.userId, coreWorkspaceKey: body.workspaceKey }, select: { id: true } })
    if (!tenant) throw new BadRequestException('Workspace not found.')
    const app = await prisma.tenantApp.findUnique({ where: { tenantId_coreAppId: { tenantId: tenant.id, coreAppId: body.coreAppId } }, select: { id: true } })
    if (!app) throw new BadRequestException('App not found.')
    return this.projectServices.deployConfig(app.id)
  }

  /** Agent -> canonical catalog. Idempotent by product slug; never overwrites fields the merchant edited. */
  @Post('catalog/sync')
  async catalogSync(@Body() body: CatalogSyncDto) {
    const tenant = await prisma.tenant.findFirst({ where: { ownerId: body.userId, coreWorkspaceKey: body.workspaceKey }, select: { id: true, ownerId: true } })
    if (!tenant) throw new BadRequestException('Workspace not found.')
    return this.products.upsertGenerated(tenant, body.products)
  }

  @Post('publish/begin')
  publishBegin(@Body() body: PublishBeginDto) { return this.publish.begin(body) }

  @Post('publish/active-run')
  publishActiveRun(@Body() body: PublishActiveRunDto) { return this.publish.assertNoActiveRun(body) }

  @Post('publish/queue/claim')
  publishQueueClaim(@Body() body: PublishQueueClaimDto) { return this.publish.claimNext(body) }

  @Post('publish/queue/renew')
  publishQueueRenew(@Body() body: PublishQueueLeaseDto) { return this.publish.renewQueueLease({ ...body, leaseSeconds: body.leaseSeconds ?? 120 }) }

  @Post('publish/queue/release')
  publishQueueRelease(@Body() body: PublishQueueLeaseDto) { return this.publish.releaseQueueLease(body) }

  @Post('publish/queue/reserve-vercel')
  publishQueueReserveVercel(@Body() body: PublishQueueBudgetDto) { return this.publish.reserveVercelBudget(body) }

  @Post('publish/reconciliation/projects')
  publishReconciliationProjects() { return this.publish.reconciliationProjects() }

  @Post('publish/reconciliation/unexpected')
  publishUnexpectedDeployment(@Body() body: UnexpectedProviderDeploymentDto) { return this.publish.recordUnexpectedProviderDeployment(body) }

  @Post('publish/project')
  publishProject(@Body() body: PublishProjectDto) { return this.publish.saveProject(body) }

  @Post('publish/status')
  publishStatus(@Body() body: PublishUserAppDto) { return this.publish.status(body.userId, body.appId, body.workspaceKey) }

  @Post('publish/history')
  publishHistory(@Body() body: PublishUserAppDto) { return this.publish.deployments(body.userId, body.appId, body.limit, body.cursor, body.workspaceKey) }

  @Post('publish/deployment')
  publishDeployment(@Body() body: PublishUserDeploymentDto) { return this.publish.deployment(body.userId, body.deploymentId, body.sinceSeq) }

  @Post('publish/migration/begin')
  publishMigrationBegin(@Body() body: PublishMigrationBeginDto) { return this.publish.beginMigration(body) }

  @Post('publish/artifacts/retained')
  publishRetainedArtifacts(@Body() body: PublishRetainedArtifactsDto) { return this.publish.retainedArtifacts(body) }

  @Post('publish/progress')
  publishProgress(@Body() body: PublishProgressDto) { return this.publish.progress(body) }

  @Post('publish/finish')
  publishFinish(@Body() body: PublishFinishDto) { return this.publish.finish(body) }

  @Post('publish/unpublish/begin')
  publishUnpublishBegin(@Body() body: PublishUnpublishDto) { return this.publish.beginUnpublish(body) }

  @Post('publish/unpublish/finish')
  publishUnpublishFinish(@Body() body: PublishUnpublishDto) { return this.publish.finishUnpublish(body) }

  @Post('publish/rename/begin')
  publishRenameBegin(@Body() body: PublishRenameDto) { return this.publish.beginRename(body) }

  @Post('publish/rename/finish')
  publishRenameFinish(@Body() body: PublishRenameDto) { return this.publish.finishRename(body) }

  @Post('github/push-result')
  githubPushResult(@Body() body: GithubPushResultDto) { return this.publish.pushResult(body) }

  @Post('publish/repository-info')
  publishRepositoryInfo(@Body() body: RepositoryInfoDto) { return this.publish.repositoryInfo(body) }

  @Post('publish/repository-saved')
  publishRepositorySaved(@Body() body: PublishRepositoryDto) {
    if (!body.githubRepoId || !body.githubRepoFullName || !body.githubRepoVisibility) throw new Error('Repository metadata is incomplete.')
    return this.publish.repositorySaved({ ...body, githubRepoId: body.githubRepoId, githubRepoFullName: body.githubRepoFullName, githubRepoVisibility: body.githubRepoVisibility })
  }

  @Post('publish/edit-lease/acquire')
  publishEditLeaseAcquire(@Body() body: EditLeaseDto) { return this.publish.acquireEditLease(body) }

  @Post('publish/edit-lease/renew')
  publishEditLeaseRenew(@Body() body: EditLeaseDto) { return this.publish.renewEditLease(body) }

  @Post('publish/edit-lease/release')
  publishEditLeaseRelease(@Body() body: EditLeaseDto) { return this.publish.releaseEditLease(body) }

  @Post('workspace/state')
  publishWorkspaceState(@Body() body: WorkspacePublishStateDto) { return this.publish.workspaceState(body) }

  /** Build evidence the gateway observed in the sandbox (executed build, file manifest, QA availability) for a run. */
  @Post('run-evidence')
  runEvidence(@Body() body: RunEvidenceDto) { return this.runs.recordGatewayEvidence(body) }

  @Post('workspace-persistence/begin')
  workspacePersistenceBegin(@Body() body: WorkspacePersistenceBeginDto) { return this.publish.persistenceBegin(body) }

  @Post('workspace-persistence/transition')
  workspacePersistenceTransition(@Body() body: WorkspacePersistenceTransitionDto) { return this.publish.persistenceTransition(body) }

  @Post('workspace-persistence/latest')
  workspacePersistenceLatest(@Body() body: WorkspacePersistenceLatestDto) { return this.publish.persistenceLatest(body.workspaceKey) }
}
