import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { CoreServiceGuard } from '../core-internal/core-service.guard'
import { FigmaController, FigmaInternalController } from './figma.controller'
import { FigmaService } from './figma.service'

@Module({ imports: [AuthModule], controllers: [FigmaController, FigmaInternalController], providers: [FigmaService, CoreServiceGuard] })
export class IntegrationsModule {}
