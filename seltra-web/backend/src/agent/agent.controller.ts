//apps/api/src/agent/agent.controller.ts
import { Body, Controller, Get, Headers, HttpCode, Param, Post, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { AgentService } from './agent.service'
import { StoreService } from '../store/store.service'
import { ChatService } from './chat.service'
import { CommerceActionsService } from './commerce-actions.service'
import { JwtService } from '@nestjs/jwt'
import { resolveUserIdFromAuthorization } from '../auth/resolve-user'

class BuildStoreDto {
  prompt!: string
}

class AgentMessageDto {
  storeId!: string
  message!: string
  conversationId?: string
  attachments?: unknown[]
  hasAttachments?: boolean
  language?: string
}

function responseLanguage(language: string | undefined): 'English' | 'French' | 'Arabic' {
  return language === 'French' || language === 'Arabic' ? language : 'English'
}

@Controller('seltra/agent')
export class AgentController {
  constructor(
    private readonly agentService: AgentService,
    private readonly storeService: StoreService,
    private readonly chatService: ChatService,
    private readonly commerceActions: CommerceActionsService,
    private readonly jwt: JwtService,
  ) {}

  /** A free, read-only answer for Chat mode. It does not start a sandbox, spend credits or change the store. */
  @Post('chat')
  @HttpCode(200)
  async chat(@Body() body: { message?: string; history?: Array<{ role?: string; content?: string }>; projectId?: string; language?: string }, @Headers('authorization') authorization?: string) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt, true)
    return this.chatService.reply(userId as string, body)
  }

  /** Carries out an invoice or customer message the merchant just confirmed on a card in the chat. */
  @Post('commerce/confirm')
  @HttpCode(200)
  async confirmCommerceAction(@Body() body: { token?: string }, @Headers('authorization') authorization?: string) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt, true)
    return this.commerceActions.confirm(authorization, userId as string, body?.token)
  }

  @Post('build')
  @HttpCode(200)
  buildStore(@Body() body: BuildStoreDto) {
    return this.agentService.buildStore(body.prompt)
  }

  @Post('message')
  @HttpCode(200)
  sendMessage(@Body() body: AgentMessageDto) {
    return this.agentService.sendMessage(body.storeId, body.message, body.conversationId, {
      hasAttachments: Boolean(body.hasAttachments || body.attachments?.length),
      language: responseLanguage(body.language),
    })
  }

  @Post('stream')
  @HttpCode(200)
  async streamMessage(@Body() body: AgentMessageDto, @Req() req: Request, @Res() res: Response) {
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    res.setHeader('Connection', 'keep-alive')
    const requestId = req.headers['x-request-id'] ?? req.headers['x-dyad-request-id']
    if (typeof requestId === 'string') res.setHeader('X-Request-ID', requestId)

    const result = await this.agentService.sendMessage(
      body.storeId,
      body.message,
      body.conversationId,
      {
        hasAttachments: Boolean(body.hasAttachments || body.attachments?.length),
        language: responseLanguage(body.language),
      },
    )

    for (const chunk of result.reply.match(/.{1,32}(\s|$)/g) ?? [result.reply]) {
      res.write(`data: ${JSON.stringify({ chunk, conversationId: result.conversationId })}\n\n`)
    }

    res.write(`data: ${JSON.stringify({ conversationId: result.conversationId, actions: result.actions })}\n\n`)
    res.write('data: [DONE]\n\n')
    res.end()
  }

  @Get('agent/:storeId/credits')
  async getCredits(@Param('storeId') storeId: string) {
    const store = await this.storeService.findByIdOrSlug(storeId)
    return this.agentService.getCreditStatus(store.id)
  }
}
