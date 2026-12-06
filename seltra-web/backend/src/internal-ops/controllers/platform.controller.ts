//controllers/platform.controller.ts
import { Controller, Get, Query, UseFilters, UseGuards } from '@nestjs/common'
import { ApiOperation, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger'
import { OpsExceptionFilter } from '../filters/ops-exception.filter'
import { OpsApiKeyGuard } from '../guards/ops-api-key.guard'
import { PlatformService } from '../services/platform.service'

function clamp(raw: string | undefined, fallback: number, max: number) {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback
}

@ApiTags('Internal Ops Platform')
@ApiSecurity('internal-api-key')
@Controller('internal/ops/platform')
@UseGuards(OpsApiKeyGuard)
@UseFilters(OpsExceptionFilter)
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get('orders')
  @ApiOperation({ summary: 'Recent orders across all stores' })
  @ApiQuery({ name: 'limit', required: false })
  orders(@Query('limit') limit?: string) {
    return this.platform.orders(clamp(limit, 200, 1000))
  }

  @Get('order-activity')
  @ApiOperation({ summary: 'Slim order rows for retention and feature usage' })
  orderActivity(@Query('limit') limit?: string) {
    return this.platform.orderActivity(clamp(limit, 5000, 20000))
  }

  @Get('merchant-activity')
  @ApiOperation({ summary: 'Every store with its last activity time' })
  merchantActivity() {
    return this.platform.merchantActivity()
  }

  @Get('onboarding')
  @ApiOperation({ summary: 'Applications and stores for the Merchant Success funnel' })
  onboarding() {
    return this.platform.onboarding()
  }

  @Get('ai')
  @ApiOperation({ summary: 'Recent AI invocations and agent counts' })
  ai(@Query('limit') limit?: string) {
    return this.platform.aiInvocations(clamp(limit, 200, 2000))
  }

  @Get('events')
  @ApiOperation({ summary: 'Recent platform events' })
  events(@Query('limit') limit?: string) {
    return this.platform.platformEvents(clamp(limit, 500, 2000))
  }

  @Get('domains')
  @ApiOperation({ summary: 'Merchant custom domains and their connection state' })
  domains() {
    return this.platform.domains()
  }

  @Get('health-history')
  @ApiOperation({ summary: 'Recent service health samples, newest first' })
  healthHistory() {
    return this.platform.healthHistory()
  }
}
