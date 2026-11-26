import { Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { AppAuthService } from './app-auth.service'
import { AppServicesController } from './app-services.controller'
import { DataService } from './data.service'
import { MerchantServicesController } from './merchant-services.controller'
import { ProjectDataDb } from './project-data.db'
import { ProjectServicesService } from './project-services.service'
import { ProvisioningService } from './provisioning.service'
import { GuardianService } from './guardian.service'
import { FilesService } from './files.service'
import { AppMailer } from './app-mailer'
import { ResendService } from '../resend/resend.service'

@Module({
  imports: [JwtModule.register({ secret: process.env.JWT_SECRET || 'change-me', signOptions: { expiresIn: '7d' } })],
  controllers: [AppServicesController, MerchantServicesController],
  providers: [ProjectDataDb, ProvisioningService, DataService, AppAuthService, ProjectServicesService, GuardianService, ResendService, FilesService, AppMailer],
  exports: [ProjectDataDb, ProvisioningService, DataService, AppAuthService, ProjectServicesService, FilesService],
})
export class ProjectServicesModule {}
