//store/products.controller.ts
import {
  BadRequestException,
  Body, Controller, Delete, Get, Headers, HttpCode,
  Param, Patch, Post, Query,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { prisma } from '../db'
import { UnauthorizedException, NotFoundException } from '@nestjs/common'
import { TenantEventsService } from '../internal-ops/events/tenant-events.service'
import { ProductsService } from './products.service'
import { linkPublishedProductImages } from './product-images'

class BulkProductActionDto {
  action!: 'increase_prices_percent' | 'premium_names' | 'set_category'
  percent?: number
  category?: string
}

@Controller('seltra/store/:storeId/products')
export class ProductsController {

  constructor(
    private readonly jwtService: JwtService,
    private readonly tenantEvents: TenantEventsService,
    private readonly products: ProductsService,
  ) {}

  @Get()
  async list(
    @Param('storeId') storeId: string,
    @Headers('authorization') auth?: string,
    @Query('page') pageQuery = '1',
    @Query('perPage') perPageQuery = '12',
    @Query('q') search?: string,
    @Query('status') status?: string,
    @Query('category') category?: string,
  ) {
    const tenant = await this.assertOwner(storeId, auth)
    const page = Math.max(1, Number(pageQuery) || 1)
    const perPage = Math.min(500, Math.max(1, Number(perPageQuery) || 12))
    // Products made from a plan have no photo records until the store's own photos are linked: do it once here for stores that are already live.
    if (page === 1 && !search) {
      const live = await prisma.tenantApp.findFirst({ where: { tenantId: tenant.id, publicationStatus: 'PUBLISHED' }, select: { publishedUrl: true } })
      if (live?.publishedUrl) await linkPublishedProductImages(tenant.id, live.publishedUrl).catch(() => 0)
    }
    return this.products.list(tenant.id, { page, perPage, search, status, category })
  }

  @Get(':productId')
  async getOne(@Param('storeId') storeId: string, @Param('productId') productId: string, @Headers('authorization') auth?: string) {
    const tenant = await this.assertOwner(storeId, auth)
    return this.products.get(tenant.id, productId)
  }

  @Post()
  async create(@Param('storeId') storeId: string, @Body() body: Record<string, unknown>, @Headers('authorization') auth?: string) {
    const tenant = await this.assertOwner(storeId, auth)
    const product = await this.products.create(tenant, body)
    void this.tenantEvents.recordForTenant(tenant.id, 'product_added', { productId: product.id, name: product.name })
    return product
  }

  @Patch()
  async bulkUpdate(
    @Param('storeId') storeId: string,
    @Body() body: BulkProductActionDto,
    @Headers('authorization') auth?: string,
  ) {
    const tenant = await this.assertOwner(storeId, auth)
    const { data } = await this.products.list(tenant.id, { page: 1, perPage: 500 })
    for (const product of data) {
      if (body.action === 'increase_prices_percent') {
        const percent = Number(body.percent ?? 10)
        await this.products.update(tenant.id, product.id, { price: (Number(product.price) * (1 + percent / 100)).toFixed(2), ...(product.compareAtPrice ? { compareAtPrice: null } : {}) })
      } else if (body.action === 'premium_names') {
        if (!/premium|signature|reserve/i.test(product.name)) await this.products.update(tenant.id, product.id, { name: `Signature ${product.name}`.slice(0, 200) })
      } else if (body.action === 'set_category' && body.category) {
        await this.products.update(tenant.id, product.id, { category: body.category })
      }
    }
    const updated = await this.products.list(tenant.id, { page: 1, perPage: 500 })
    void this.tenantEvents.recordForTenant(tenant.id, 'ai_invocation', { action: `bulk_${body.action}`, count: updated.data.length })
    return { data: updated.data, count: updated.data.length }
  }

  /** Body may carry `expectedVersion` (the version the merchant loaded) to detect concurrent edits. */
  @Patch(':productId')
  async update(
    @Param('storeId') storeId: string,
    @Param('productId') productId: string,
    @Body() body: Record<string, unknown>,
    @Headers('authorization') auth?: string,
  ) {
    const tenant = await this.assertOwner(storeId, auth)
    const { expectedVersion, ...fields } = body ?? {}
    const version = expectedVersion === undefined || expectedVersion === null ? undefined : Number(expectedVersion)
    if (version !== undefined && !Number.isInteger(version)) throw new BadRequestException('expectedVersion must be an integer')
    return this.products.update(tenant.id, productId, fields, version)
  }

  @Delete(':productId')
  @HttpCode(200)
  async remove(
    @Param('storeId') storeId: string,
    @Param('productId') productId: string,
    @Headers('authorization') auth?: string,
  ) {
    const tenant = await this.assertOwner(storeId, auth)
    return this.products.remove(tenant.id, productId)
  }

  
private async assertOwner(storeId: string, authorization?: string) {
    const { resolveUserIdFromAuthorization } = await import('../auth/resolve-user')
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwtService, true)
    // Support both UUID and slug
    const tenant = await prisma.tenant.findFirst({
      where: { OR: [{ id: storeId }, { slug: storeId }], ownerId: userId! },
    })
    if (!tenant) throw new NotFoundException('Store not found')
    return tenant
  }
}
