import { Controller, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
import { NotificationsService } from './notifications.service'

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@Headers('authorization') authorization?: string, @Query('tenantId') tenantId?: string) {
    return this.notifications.list(authorization, tenantId)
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
