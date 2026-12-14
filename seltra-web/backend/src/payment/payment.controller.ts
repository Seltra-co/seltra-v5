//seltra-web/backend/src/payment/payment.controller.ts
import { BadRequestException, Body, Controller, Get, Headers, HttpException, HttpStatus, Post, Query, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { clientIpKey, isSharedIpKey } from '../common/client-ip'
import { RateLimiter } from '../project-services/rate-limiter'
import { PaymentService } from './payment.service'

const VERIFY_REFERENCE = /^[A-Za-z0-9_-]{1,200}$/
const verifyByReference = new RateLimiter(20, 60_000)
const verifyByAddress = new RateLimiter(120, 60_000)
import { ConfirmDisbursementDto, RequestDisbursementDto, ValidatePayoutDto } from './payout.dto'

class InitializePaymentDto {
  tenantId!: string
  items!: Array<{
    productId?: string
    product?: { id?: string; name?: string; price?: string | number }
    name?: string
    quantity: number
    price?: string | number
    selectedVariants?: Record<string, string>
  }>
  customerEmail!: string
  customerName?: string
  customerPhone?: string
  shippingAddress?: string
  shippingCity?: string
  shippingCountry?: string
  marketingOptIn?: boolean
  deliveryTier?: { id: string; label: string; priceFrom: number; currency: string }
  callbackUrl?: string
}

@Controller('payment')
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Post('initialize')
  initialize(@Body() body: InitializePaymentDto) {
    return this.paymentService.initializePayment(
      body.tenantId,
      body.items,
      body.customerEmail,
      body.customerName,
      {
        customerPhone: body.customerPhone,
        shippingAddress: body.shippingAddress,
        shippingCity: body.shippingCity,
        shippingCountry: body.shippingCountry,
        marketingOptIn: body.marketingOptIn,
        deliveryTier: body.deliveryTier,
      },
      body.callbackUrl,
    )
  }

  @Get('ledger')
  ledger(
    @Headers('authorization') authorization?: string,
    @Query('tenantId') tenantId?: string,
    @Query('page') page = '1',
    @Query('perPage') perPage = '10',
  ) {
    return this.paymentService.getMerchantLedger(authorization, tenantId, Number(page) || 1, Number(perPage) || 10)
  }

  @Get('payout-options')
  payoutOptions() {
    return this.paymentService.getPayoutOptions()
  }

  @Post('payout/validate')
  validatePayout(@Headers('authorization') authorization: string | undefined, @Body() body: ValidatePayoutDto) {
    return this.paymentService.validatePayoutAccount(authorization, body)
  }

  @Post('disbursement/request')
  requestDisbursement(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: RequestDisbursementDto,
  ) {
    return this.paymentService.requestDisbursement(authorization, body.tenantId, body.amount)
  }

  @Post('disbursement/confirm')
  confirmDisbursement(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: ConfirmDisbursementDto,
  ) {
    return this.paymentService.confirmDisbursement(authorization, body)
  }

  @Get('sales')
  sales(
    @Headers('authorization') authorization: string | undefined,
    @Query('tenantId') tenantId?: string,
    @Query('page') page = '1',
    @Query('perPage') perPage = '20',
    @Query('range') range?: string,
  ) {
    return this.paymentService.getMerchantSales(
      authorization,
      Number(page) || 1,
      Number(perPage) || 20,
      tenantId,
      range,
    )
  }

  @Get('orders')
  orders(
    @Headers('authorization') authorization: string | undefined,
    @Query('tenantId') tenantId?: string,
    @Query('page') page = '1',
    @Query('perPage') perPage = '20',
  ) {
    return this.paymentService.getMerchantSales(
      authorization,
      Number(page) || 1,
      Number(perPage) || 20,
      tenantId,
    )
  }

  @Get('customers')
  customers(
    @Headers('authorization') authorization: string | undefined,
    @Query('tenantId') tenantId?: string,
    @Query('page') page = '1',
    @Query('perPage') perPage = '10',
  ) {
    return this.paymentService.getMerchantCustomers(authorization, tenantId, Number(page) || 1, Number(perPage) || 10)
  }

  // Public, so it is throttled: per reference (a confirmation page polls about 8 times a minute at most) and per
  // address (generous, since many shoppers share one mobile-network address).
  @Get('verify')
  verify(
    @Query('reference') reference: string,
    @Query('return') returnUrl: string | undefined,
    @Query('rsig') returnSignature: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (typeof reference !== 'string' || !VERIFY_REFERENCE.test(reference)) throw new BadRequestException('Invalid payment reference')
    const address = clientIpKey(req)
    const wait = verifyByReference.take(reference) || verifyByAddress.take(address, Date.now(), isSharedIpKey(address) ? 2_000 : 120)
    if (wait) {
      res.setHeader('Retry-After', String(wait))
      // Shaped like a pending answer so a confirmation page keeps waiting instead of reporting a failed payment.
      throw new HttpException({ success: false, status: 'pending', message: 'Still confirming your payment. This page will update automatically.', retryAfter: wait }, HttpStatus.TOO_MANY_REQUESTS)
    }
    return this.paymentService.verifyPayment(reference, typeof returnUrl === 'string' ? returnUrl : undefined, typeof returnSignature === 'string' ? returnSignature : undefined)
  }
}
