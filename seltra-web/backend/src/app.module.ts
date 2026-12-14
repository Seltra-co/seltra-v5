// apps/api/src/app.module.ts
import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { ScheduleModule } from '@nestjs/schedule'
import { AppController } from './app.controller'
import { AppService } from './app.service'
import { AgentModule } from './agent/agent.module'
import { AuthModule } from './auth/auth.module'
import { StoreModule } from './store/store.module'
import { OrdersModule } from './orders/orders.module'
import { HealthModule } from './health/health.module'
import { KeepAliveModule } from './keep-alive/keep-alive.module'
import { ConversationsModule } from './conversations/conversations.module'
import { PaymentModule } from './payment/payment.module'
import { ApplicationModule } from './application/application.module'
import { ResendService } from './resend/resend.service';
import { InternalOpsModule } from './internal-ops/internal-ops.module'
import { NotificationsModule } from './notifications/notifications.module'
import { InvoicesModule } from './invoices/invoices.module'
import { MarketingModule } from './marketing/marketing.module'
import { BuilderModule } from './builder/builder.module'
import { CoreInternalModule } from './core-internal/core-internal.module'
import { ProjectBriefModule } from './project-brief/project-brief.module'
import { StorefrontModule } from './storefront/storefront.module'
import { SeltraEngineModule } from './engine/engine.module'
import { PublishModule } from './publish/publish.module'
import { CareersModule } from './careers/careers.module'
import { ShowcaseModule } from './showcase/showcase.module'
import { InsightsModule } from './insights/insights.module'
import { ProjectServicesModule } from './project-services/project-services.module'
import { BillingModule } from './billing/billing.module'

import { IntegrationsModule } from './integrations/integrations.module'
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    ScheduleModule.forRoot(),   // enables @Cron decorators globally
    AuthModule,
    AgentModule,
    StoreModule,
    PaymentModule,
    OrdersModule,
    ConversationsModule,
    ApplicationModule,
    NotificationsModule,
    InvoicesModule,
    MarketingModule,
    BuilderModule,
    CoreInternalModule,
    ProjectBriefModule,
    StorefrontModule,
    InternalOpsModule,
    HealthModule,
    KeepAliveModule,
    SeltraEngineModule,
    PublishModule,
    CareersModule,
    ShowcaseModule,
    InsightsModule,
    ProjectServicesModule,
    BillingModule,
    IntegrationsModule,
  ],
  controllers: [AppController],
  providers: [AppService, ResendService],
})
export class AppModule {}
