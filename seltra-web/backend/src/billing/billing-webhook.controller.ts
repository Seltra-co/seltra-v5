import { BadRequestException, Controller, Headers, HttpCode, Param, Post, Req, UnauthorizedException } from '@nestjs/common'
import type { Request } from 'express'
import { BillingService } from './billing.service'

// Provider webhooks are isolated per provider and verified against the RAW body (captured in main.ts).
@Controller('webhooks/payments')
export class BillingWebhookController {
  constructor(private readonly billing: BillingService) {}

  @Post(':provider')
  @HttpCode(200)
  async handle(@Param('provider') provider: string, @Req() req: Request & { rawBody?: Buffer }, @Headers() headers: Record<string, string | string[] | undefined>) {
    if (!req.rawBody) throw new BadRequestException('Missing body')
    try {
      this.billing.registry.get(provider)
    } catch {
      throw new BadRequestException('Unknown provider')
    }
    try {
      return await this.billing.handleWebhook(provider, req.rawBody, headers)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (/signature|timestamp|secret|event id/i.test(message)) throw new UnauthorizedException('Invalid webhook')
      throw error
    }
  }
}
