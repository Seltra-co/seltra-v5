import { Controller, Get, Headers, Query } from '@nestjs/common'
import { InsightsService } from './insights.service'

@Controller('insights')
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @Get('overview')
  overview(@Headers('authorization') authorization?: string, @Query('tenantId') tenantId?: string, @Query('range') range?: string) {
    return this.insights.overview(authorization, tenantId, range)
  }
}
