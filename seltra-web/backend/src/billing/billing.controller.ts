import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Req } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Type } from 'class-transformer'
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateNested } from 'class-validator'
import type { Request } from 'express'
import { resolveUserIdFromAuthorization } from '../auth/resolve-user'
import { BillingService } from './billing.service'
import { DomainService } from './domain.service'

class CheckoutDto {
  @IsOptional() @IsIn(['monthly', 'yearly']) period?: string
}

class SearchDto {
  @IsString() @Length(1, 253) query!: string
}

class ContactDto {
  @IsString() @Length(1, 60) firstName!: string
  @IsString() @Length(1, 60) lastName!: string
  @IsEmail() email!: string
  @IsString() @Length(5, 25) phone!: string
  @IsString() @Length(1, 120) address1!: string
  @IsString() @Length(1, 80) city!: string
  @IsString() @Length(2, 2) country!: string
  @IsString() @Length(1, 80) state!: string
  @IsString() @Length(1, 20) postalCode!: string
}

class DomainOrderDto {
  @IsString() @MaxLength(253) domain!: string
  @IsOptional() @IsUUID() tenantId?: string
  @ValidateNested() @Type(() => ContactDto) contact!: ContactDto
}

class ConnectDto {
  @IsUUID() tenantId!: string
  @IsOptional() @IsBoolean() confirmReplace?: boolean
}

class CardRenewDto {
  @IsBoolean() enabled!: boolean
}

class TransferQuoteDto {
  @IsString() @MaxLength(253) domain!: string
  @IsString() @Length(1, 200) authCode!: string
}

class TransferOrderDto extends TransferQuoteDto {
  @IsOptional() @IsUUID() tenantId?: string
  @ValidateNested() @Type(() => ContactDto) contact!: ContactDto
  @IsBoolean() acknowledgeDns!: boolean
}

@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService, private readonly domains: DomainService, private readonly jwt: JwtService) {}

  private uid(authorization?: string) {
    return resolveUserIdFromAuthorization(authorization, this.jwt) as Promise<string>
  }

  @Get('summary')
  async summary(@Headers('authorization') auth?: string) {
    return this.billing.summary(await this.uid(auth))
  }

  @Post('checkout')
  @HttpCode(200)
  async checkout(@Headers('authorization') auth: string | undefined, @Body() body: CheckoutDto) {
    const { checkoutUrl, attemptId } = await this.billing.startProCheckout(await this.uid(auth), body.period ?? 'monthly')
    return { checkoutUrl, attemptId }
  }

  @Get('payments/:id')
  async payment(@Headers('authorization') auth: string | undefined, @Param('id') id: string) {
    return this.billing.attemptStatus(await this.uid(auth), id)
  }

  @Post('subscription/cancel')
  @HttpCode(200)
  async cancel(@Headers('authorization') auth: string | undefined, @Req() req: Request) {
    return this.billing.cancelSubscription(await this.uid(auth), req.header('x-request-id'))
  }

  // ── Domains ────────────────────────────────────────────────────────────────────────────────────

  @Get('domains')
  async listDomains(@Headers('authorization') auth?: string) {
    return this.domains.list(await this.uid(auth))
  }

  @Post('domains/search')
  @HttpCode(200)
  async search(@Headers('authorization') auth: string | undefined, @Body() body: SearchDto) {
    return this.domains.search(await this.uid(auth), body.query)
  }

  @Post('domains/orders')
  @HttpCode(200)
  async order(@Headers('authorization') auth: string | undefined, @Body() body: DomainOrderDto) {
    return this.domains.createOrder(await this.uid(auth), { domain: body.domain, tenantId: body.tenantId, contact: { ...body.contact, country: body.contact.country.toUpperCase() } })
  }

  @Get('domains/orders/:id')
  async getOrder(@Headers('authorization') auth: string | undefined, @Param('id') id: string) {
    return this.domains.getOrder(await this.uid(auth), id)
  }

  @Post('domains/:id/connect')
  @HttpCode(200)
  async connect(@Headers('authorization') auth: string | undefined, @Param('id') id: string, @Body() body: ConnectDto) {
    return this.domains.connect(await this.uid(auth), id, body.tenantId, body.confirmReplace === true)
  }

  @Post('domains/transfer/quote')
  @HttpCode(200)
  async transferQuote(@Headers('authorization') auth: string | undefined, @Body() body: TransferQuoteDto) {
    return this.domains.transferQuote(await this.uid(auth), body)
  }

  @Post('domains/transfer')
  @HttpCode(200)
  async transfer(@Headers('authorization') auth: string | undefined, @Body() body: TransferOrderDto) {
    return this.domains.createTransferOrder(await this.uid(auth), { ...body, contact: { ...body.contact, country: body.contact.country.toUpperCase() } })
  }

  @Post('domains/:id/renew')
  @HttpCode(200)
  async renew(@Headers('authorization') auth: string | undefined, @Param('id') id: string) {
    return this.domains.createRenewalOrder(await this.uid(auth), id)
  }

  @Get('payment-methods')
  async paymentMethods(@Headers('authorization') auth?: string) {
    return this.billing.listPaymentMethods(await this.uid(auth))
  }

  @Post('payment-methods/setup')
  @HttpCode(200)
  async setupCard(@Headers('authorization') auth?: string) {
    return this.billing.startCardSetup(await this.uid(auth))
  }

  @Delete('payment-methods/:id')
  async removeCard(@Headers('authorization') auth: string | undefined, @Param('id') id: string) {
    return this.billing.removePaymentMethod(await this.uid(auth), id)
  }

  @Post('domains/:id/card-renew')
  @HttpCode(200)
  async cardRenew(@Headers('authorization') auth: string | undefined, @Param('id') id: string, @Body() body: CardRenewDto) {
    return this.domains.setCardRenew(await this.uid(auth), id, body.enabled)
  }

  @Delete('domains/:id/connection')
  async disconnect(@Headers('authorization') auth: string | undefined, @Param('id') id: string) {
    return this.domains.disconnect(await this.uid(auth), id)
  }
}
