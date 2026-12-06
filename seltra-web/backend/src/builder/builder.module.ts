import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { BuilderController } from './builder.controller'
import { BuilderService } from './builder.service'
import { TranscribeService } from './transcribe.service'
import { CoreServiceGuard } from '../core-internal/core-service.guard'
import { CreditsService } from '../credits/credits.service'
import { ProjectServicesModule } from '../project-services/project-services.module'
import { StoreModule } from '../store/store.module'

@Module({ imports: [AuthModule, ProjectServicesModule, StoreModule], controllers: [BuilderController], providers: [BuilderService, CoreServiceGuard, CreditsService, TranscribeService], exports: [BuilderService] })
export class BuilderModule {}
