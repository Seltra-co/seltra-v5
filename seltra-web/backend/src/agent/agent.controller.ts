//apps/api/src/agent/agent.controller.ts
import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { AgentService } from './agent.service'
import { StoreService } from '../store/store.service'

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
    private readonly storeService: StoreService
  ) {}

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
