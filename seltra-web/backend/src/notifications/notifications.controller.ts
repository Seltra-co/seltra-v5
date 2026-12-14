import { Controller, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { NotificationsService } from './notifications.service'
import { subscribeMerchantEvents } from './merchant-live'

const STREAM_MAX_MS = 25 * 60_000 // the dashboard reconnects with a fresh token
const HEARTBEAT_MS = 25_000 // under typical 30–60 s proxy idle limits

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@Headers('authorization') authorization?: string, @Query('tenantId') tenantId?: string) {
    return this.notifications.list(authorization, tenantId)
  }

  /** Live merchant activity (paid orders, new notifications, status changes) as server-sent events. */
  @Get('stream')
  async stream(@Req() req: Request, @Res() res: Response, @Headers('authorization') authorization?: string) {
    const userId = await this.notifications.userIdFor(authorization)
    res.status(200)
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders?.()
    res.write(`event: ready\ndata: {}\n\n`)

    const unsubscribe = subscribeMerchantEvents(userId, (event) => {
      res.write(`event: activity\ndata: ${JSON.stringify(event)}\n\n`)
    })
    const heartbeat = setInterval(() => res.write(`: ping\n\n`), HEARTBEAT_MS)
    const close = () => {
      clearInterval(heartbeat)
      clearTimeout(limit)
      unsubscribe()
    }
    const limit = setTimeout(() => { close(); res.end() }, STREAM_MAX_MS)
    req.on('close', close)
  }

  @Get('updates')
  updates(@Headers('authorization') authorization?: string, @Query('tenantId') tenantId?: string) {
    return this.notifications.updates(authorization, tenantId)
  }

  @Post('updates/:id/dismiss')
  dismissUpdate(@Param('id', new ParseUUIDPipe()) id: string, @Headers('authorization') authorization?: string) {
    return this.notifications.dismissUpdate(authorization, id)
  }

  @Patch('read')
  markAllRead(@Headers('authorization') authorization?: string, @Query('tenantId') tenantId?: string) {
    return this.notifications.markAllRead(authorization, tenantId)
  }
}
