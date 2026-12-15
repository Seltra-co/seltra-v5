import { Body, Controller, Get, Header, Headers, Ip, Param, Post, Query } from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { StorefrontCheckoutDto, StorefrontConfirmDto } from './storefront.dto'
import { StorefrontService } from './storefront.service'

@ApiTags('storefront')
@Controller('storefront/:slug')
export class StorefrontController {
  constructor(private readonly storefront: StorefrontService) {}

  @Get('store')
  @ApiOperation({ summary: 'Read public store details for a generated storefront' })
  getStore(@Param('slug') slug: string) { return this.storefront.getStore(slug) }

  @Get('branding')
  // Read by the store router on every cache miss: whether the "Powered by Seltra" badge is shown. Premium stores never
  // show it. Cached briefly so an upgrade or downgrade reaches the live site within minutes without a republish.
  @Header('Cache-Control', 'public, max-age=120, stale-while-revalidate=600')
  @ApiOperation({ summary: 'Whether a published store shows the Seltra badge (free plan) or not (premium)' })
  getBranding(@Param('slug') slug: string) { return this.storefront.getBranding(slug) }

  @Get('products')
  // Short shared cache: merchant edits reach visitors within ~15s while absorbing bursts.
  @Header('Cache-Control', 'public, max-age=15, stale-while-revalidate=60')
  @ApiOperation({ summary: 'Read active catalog products for a generated storefront' })
  getProducts(@Param('slug') slug: string, @Query('category') category?: string) { return this.storefront.getProducts(slug, category) }

  @Get('categories')
  getCategories(@Param('slug') slug: string) { return this.storefront.getCategories(slug) }

  @Get('shipping')
  getShipping(@Param('slug') slug: string) { return this.storefront.getShipping(slug) }

  @Get('delivery-quote')
  @ApiOperation({ summary: 'Delivery fee for a basket, from the store\'s own delivery rules' })
  deliveryQuote(@Param('slug') slug: string, @Query('subtotal') subtotal = '0', @Query('town') town?: string, @Query('address') address?: string) {
    return this.storefront.deliveryQuote(slug, Number(subtotal), town, address)
  }

  @Post('checkout')
  @ApiOperation({ summary: 'Initialize checkout using server-authoritative product prices' })
  checkout(@Param('slug') slug: string, @Body() body: StorefrontCheckoutDto, @Ip() ip: string, @Headers('origin') origin?: string) {
    return this.storefront.checkout(slug, body, ip || 'unknown', origin)
  }

  @Post('orders/confirm')
  confirmCheckout(@Param('slug') slug: string, @Body() body: StorefrontConfirmDto) {
    return this.storefront.confirmCheckout(slug, body.reference)
  }

  @Get('orders/:id')
  getOrder(@Param('slug') slug: string, @Param('id') id: string, @Query('email') email = '') {
    return this.storefront.getOrder(slug, id, email)
  }
}
