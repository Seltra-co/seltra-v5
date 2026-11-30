import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { BillingController } from './billing.controller'
import { BillingService } from './billing.service'
import { BillingWebhookController } from './billing-webhook.controller'
import { DomainService } from './domain.service'
import { EntitlementService } from './entitlement.service'
import { ResendService } from '../resend/resend.service'

@Module({
  imports: [AuthModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [BillingService, EntitlementService, DomainService, ResendService],
  exports: [EntitlementService, BillingService],
})
export class BillingModule {}
