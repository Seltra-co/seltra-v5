import { Module } from '@nestjs/common'
import { CoreServiceGuard } from '../core-internal/core-service.guard'
import { ProjectBriefInternalController } from './project-brief.controller'
import { ProjectBriefService } from './project-brief.service'

@Module({ controllers: [ProjectBriefInternalController], providers: [ProjectBriefService, CoreServiceGuard], exports: [ProjectBriefService] })
export class ProjectBriefModule {}
