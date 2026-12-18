//apps/api/src/agent/agent.module.ts
import { Module } from '@nestjs/common'
import { AgentController } from './agent.controller'
import { AgentService } from './agent.service'
import { StoreModule } from '../store/store.module'
import { ContextEngine } from '../ai/context-engine.service'
import { AgentEventsService } from './agent-events.service'
import { MoolreService } from '../payment/moolre.service'
import { ChatService } from './chat.service'
import { JwtModule } from '@nestjs/jwt'
import { InvoicesModule } from '../invoices/invoices.module'
import { MarketingModule } from '../marketing/marketing.module'
import { CommerceActionsService } from './commerce-actions.service'

@Module({
  imports: [StoreModule, JwtModule.register({}), InvoicesModule, MarketingModule],
  controllers: [AgentController],
  providers: [AgentService, ContextEngine, AgentEventsService, MoolreService, ChatService, CommerceActionsService],
  exports: [AgentEventsService],
})
export class AgentModule {}
