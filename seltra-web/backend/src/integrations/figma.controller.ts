import { Body, Controller, Delete, Get, Headers, Post, Query, Res, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { randomBytes } from 'node:crypto'
import type { Response } from 'express'
import { CoreServiceGuard } from '../core-internal/core-service.guard'
import { FigmaService } from './figma.service'

@ApiTags('integrations')
@ApiBearerAuth()
@Controller('integrations/figma')
export class FigmaController {
  constructor(private readonly figma: FigmaService) {}

  @Get()
  status(@Headers('authorization') authorization: string | undefined) {
    return this.figma.status(authorization)
  }

  @Post('connect')
  connect(@Headers('authorization') authorization: string | undefined) {
    return this.figma.connectUrl(authorization)
  }

  @Delete()
  disconnect(@Headers('authorization') authorization: string | undefined) {
    return this.figma.disconnect(authorization)
  }

  /** Figma redirects the sign-in popup here (public; the sealed state carries the user). */
  @Get('callback')
  async callback(@Query('code') code: string | undefined, @Query('state') state: string | undefined, @Query('error') error: string | undefined, @Res() res: Response) {
    const nonce = randomBytes(16).toString('base64')
    const page = await this.figma.callback({ code, state, error }, nonce)
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
    res.setHeader('Cache-Control', 'no-store')
    res.type('html').send(page)
  }
}

@UseGuards(CoreServiceGuard)
@Controller('internal/core/figma')
export class FigmaInternalController {
  constructor(private readonly figma: FigmaService) {}

  @Post('token')
  token(@Body() body: { userId?: string }) {
    return this.figma.accessTokenFor(String(body?.userId ?? ''))
  }

  @Post('forget')
  forget(@Body() body: { userId?: string }) {
    return this.figma.forget(String(body?.userId ?? ''))
  }
}
