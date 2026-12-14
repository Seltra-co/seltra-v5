import { Body, Controller, Get, Headers, Param, Post, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { BuilderIntentDto, BuilderSessionDto, SyncCoreAppStateDto, SyncTenantAppDto, TranscribeDto } from './builder.dto'
import { BuilderService } from './builder.service'
import { TranscribeService } from './transcribe.service'
import { CoreServiceGuard } from '../core-internal/core-service.guard'

@ApiTags('builder')
@ApiBearerAuth()
@Controller('builder')
export class BuilderController {
  constructor(private readonly builder: BuilderService, private readonly transcriber: TranscribeService) {}

  /** Voice input for browsers without speech recognition. Audio is transcribed and discarded. */
  @Post('transcribe')
  transcribe(@Headers('authorization') authorization: string | undefined, @Body() body: TranscribeDto) {
    return this.transcriber.transcribe(authorization, body)
  }

  @Post('session')
  createSession(@Headers('authorization') authorization: string | undefined, @Body() body: BuilderSessionDto) {
    return this.builder.createSession(authorization, body.tenantId)
  }

  @Post('intent')
  promptIntent(@Headers('authorization') authorization: string | undefined, @Body() body: BuilderIntentDto) {
    return this.builder.promptIntent(authorization, body.prompt)
  }

  @Get('preview-photos')
  previewPhotos(@Headers('authorization') authorization: string | undefined, @Query('q') q?: string, @Query('count') count?: string) {
    return this.builder.previewPhotos(authorization, q, count)
  }

  @Get('credits')
  getCredits(@Headers('authorization') authorization: string | undefined, @Query('tenantId') tenantId?: string) {
    return this.builder.getCredits(authorization, tenantId)
  }

  @Post('ws-ticket')
  createWsTicket(@Headers('authorization') authorization: string | undefined, @Headers('x-seltra-run-id') runId: string | undefined, @Body() body: BuilderSessionDto) {
    return this.builder.createWsTicket(authorization, body.tenantId, body.coreToken, runId)
  }

  @Get('apps')
  listApps(@Headers('authorization') authorization: string | undefined, @Query('tenantId') tenantId: string) {
    return this.builder.listApps(authorization, tenantId)
  }

  @Post('apps/sync')
  @UseGuards(CoreServiceGuard)
  syncApp(@Body() body: SyncTenantAppDto) {
    return this.builder.syncApp(body)
  }

  @Post('apps/state')
  syncCoreAppState(@Headers('authorization') authorization: string | undefined, @Body() body: SyncCoreAppStateDto) {
    return this.builder.syncCoreAppState(authorization, body)
  }

  @Post('apps/:appId/assets/:slot/retry')
  retryAsset(@Headers('authorization') authorization: string | undefined, @Param('appId') appId: string, @Param('slot') slot: string, @Body() body: { tenantId: string; prompt: string }) {
    return this.builder.retryAsset(authorization, body.tenantId, appId, slot, body.prompt)
  }

  @Post('apps/:appId/assets/:slot/result')
  completeAssetRetry(@Headers('authorization') authorization: string | undefined, @Param('appId') appId: string, @Param('slot') slot: string, @Body() body: { tenantId: string; status: 'generated' | 'failed'; url?: string; error?: string; source?: 'pexels' | 'pixabay' | 'unsplash'; attribution?: string }) {
    return this.builder.completeAssetRetry(authorization, body.tenantId, appId, slot, body)
  }

  @Post('apps/:appId/assets/:slot/stock')
  sourceStockAsset(@Headers('authorization') authorization: string | undefined, @Param('appId') appId: string, @Body() body: { tenantId: string; prompt: string }) {
    return this.builder.sourceStockAsset(authorization, body.tenantId, appId, body.prompt)
  }

  @Post('workspace/files-sync')
  @UseGuards(CoreServiceGuard)
  syncWorkspaceFiles(@Body() body: { tenantId: string; workspaceId?: string; coreAppId?: number; runId?: string; files: Array<{ path: string; content: string }>; scaffoldFiles?: Array<{ path: string; sha256: string }>; deletePaths?: string[] }) {
    return this.builder.syncWorkspaceFiles(body)
  }

  @Post('workspace/files-verify')
  @UseGuards(CoreServiceGuard)
  verifyWorkspaceFiles(@Body() body: { tenantId: string; files: Array<{ path: string; sha256: string }>; scaffoldFiles?: Array<{ path: string; sha256: string }> }) {
    return this.builder.verifyWorkspaceFiles(body)
  }
}
