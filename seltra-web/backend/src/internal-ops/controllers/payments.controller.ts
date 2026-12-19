import { Controller, Get, UseFilters, UseGuards } from '@nestjs/common'
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger'
import { OpsExceptionFilter } from '../filters/ops-exception.filter'
import { OpsApiKeyGuard } from '../guards/ops-api-key.guard'
import { PlatformService } from '../services/platform.service'

@ApiTags('Internal Ops Payments')
@ApiSecurity('internal-api-key')
@Controller('internal/ops/payments')
@UseGuards(OpsApiKeyGuard)
@UseFilters(OpsExceptionFilter)
export class PaymentsOpsController {
  constructor(private readonly platform: PlatformService) {}

  @Get('connectors')
  @ApiOperation({ summary: 'The payment providers each store has enabled (names only, never their settings)' })
  connectors() {
    return this.platform.paymentConnectors()
  }
}
