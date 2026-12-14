import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { prisma } from '../db'
import { subscribeMerchantEvents } from '../notifications/merchant-live'
import { needsFulfilment, buildOverview, buildSuggestions, RANGES, startOfDay, type OrderRow, type Range } from './insights-calc'

const toRow = (order: { createdAt: Date; totalAmount: unknown; merchantAmount: unknown; seltraFee: unknown; status: string; items: unknown }): OrderRow => ({
  createdAt: order.createdAt,
  totalAmount: Number(order.totalAmount ?? 0),
  merchantAmount: order.merchantAmount == null ? null : Number(order.merchantAmount),
  seltraFee: order.seltraFee == null ? null : Number(order.seltraFee),
  status: order.status,
  items: Array.isArray(order.items) ? (order.items as OrderRow['items']) : [],
})

// Short-lived answers so flipping between tabs is instant. Any live event for the merchant (a payment, an order
// update) clears their entries at once, so the numbers are never stale after something actually happens.
const CACHE_MS = 20_000
const cache = new Map<string, { at: number; userId: string; value: unknown }>()
type TenantRow = NonNullable<Awaited<ReturnType<typeof prisma.tenant.findFirst>>>
const tenantMemo = new Map<string, { at: number; tenant: TenantRow }>()
const watching = new Map<string, () => void>()
function watchUser(userId: string) {
  if (watching.has(userId)) return
  watching.set(userId, subscribeMerchantEvents(userId, () => {
    for (const [key, entry] of cache) if (entry.userId === userId) cache.delete(key)
  }) as unknown as () => void)
}

@Injectable()
export class InsightsService {
  constructor(private readonly jwtService: JwtService) {}

  async overview(authorization: string | undefined, requestedTenantId: string | undefined, rangeInput?: string): Promise<Record<string, unknown>> {
    const tenant = await this.resolveTenant(authorization, requestedTenantId)
    const range: Range = RANGES.includes(rangeInput as Range) ? (rangeInput as Range) : '30d'
    const cacheKey = `${tenant.id}:${range}`
    const hit = cache.get(cacheKey)
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as Record<string, unknown>
    const now = new Date()

    const [orders, awaitingPayment, customers, ledger, products, invoices, app, photoCounts] = await Promise.all([
      prisma.order.findMany({
        where: { tenantId: tenant.id, merchantAmount: { not: null } },
        select: { createdAt: true, totalAmount: true, merchantAmount: true, seltraFee: true, status: true, items: true },
        orderBy: { createdAt: 'desc' },
        take: 5000,
      }),
      prisma.order.count({ where: { tenantId: tenant.id, merchantAmount: null, status: 'pending' } }),
      prisma.customer.findMany({ where: { tenantId: tenant.id }, select: { createdAt: true, marketingOptIn: true } }),
      prisma.merchantLedger.findUnique({ where: { tenantId: tenant.id }, select: { balance: true } }),
      prisma.product.findMany({ where: { tenantId: tenant.id, status: 'active' }, select: { id: true, name: true, quantity: true, trackInventory: true } }),
      prisma.invoice.findMany({ where: { tenantId: tenant.id, status: { in: ['sent', 'overdue'] } }, select: { total: true } }),
      prisma.tenantApp.findFirst({ where: { tenantId: tenant.id, publicationStatus: 'PUBLISHED' }, select: { publishedUrl: true } }),
      prisma.productImage.groupBy({ by: ['productId'], where: { product: { tenantId: tenant.id } } }),
    ])

    const rows = orders.map(toRow)
    const overview = buildOverview(rows, { range, now, customers, awaitingPayment, invoicesDue: invoices.length })

    const unfulfilled = rows.filter(needsFulfilment)
    const oldest = unfulfilled.reduce<number | null>((max, row) => {
      const hours = (now.getTime() - row.createdAt.getTime()) / 3_600_000
      return max === null || hours > max ? hours : max
    }, null)

    const withPhoto = new Set(photoCounts.map((row) => row.productId))
    const soldRecently = new Set<string>()
    const recentCutoff = startOfDay(new Date(now.getTime() - 30 * 86_400_000))
    for (const order of orders) {
      if (order.createdAt < recentCutoff) continue
      for (const item of Array.isArray(order.items) ? (order.items as Array<{ productId?: string }>) : []) if (item.productId) soldRecently.add(item.productId)
    }
    const quiet = rows.length >= 3 ? products.find((product) => !soldRecently.has(product.id)) : undefined

    const suggestions = buildSuggestions({
      storeName: tenant.name,
      published: Boolean(app?.publishedUrl),
      storeUrl: app?.publishedUrl ?? null,
      hasDeliveryRules: Boolean(tenant.deliveryRules),
      fulfillmentMode: tenant.fulfillmentMode ?? null,
      payoutReady: Boolean(tenant.payoutAccount && tenant.payoutProviderCode),
      ledgerBalance: Number(ledger?.balance ?? 0),
      productCount: products.length,
      productsWithoutPhoto: products.filter((product) => !withPhoto.has(product.id)).length,
      lowStock: products.filter((p) => p.trackInventory && p.quantity != null && p.quantity <= 3).map((p) => ({ name: p.name, quantity: p.quantity as number })),
      invoicesDue: invoices.length,
      invoicesDueAmount: invoices.reduce((total, invoice) => total + Number(invoice.total), 0),
      paidOrdersAllTime: rows.length,
      oldestUnfulfilledHours: oldest,
      unfulfilledCount: unfulfilled.length,
      overview,
      quietProduct: quiet?.name ?? null,
    })

    const result = { ...overview, payoutReady: Boolean(tenant.payoutAccount && tenant.payoutProviderCode && tenant.payoutMethod), ledgerBalance: Number(ledger?.balance ?? 0), productCount: products.length, suggestions, generatedAt: now.toISOString() }
    if (tenant.ownerId) {
      watchUser(tenant.ownerId)
      cache.set(cacheKey, { at: Date.now(), userId: tenant.ownerId, value: result })
    }
    return result
  }

  private async resolveTenant(authorization?: string, requestedTenantId?: string) {
    const token = authorization?.replace(/^Bearer\s+/i, '')
    if (!token) throw new UnauthorizedException('Missing bearer token')
    let userId: string
    try {
      userId = (await this.jwtService.verifyAsync<{ sub: string }>(token, { secret: process.env.JWT_SECRET || 'change-me' })).sub
    } catch {
      throw new UnauthorizedException('Invalid bearer token')
    }
    // The store row barely changes, so it is remembered for a few seconds: repeat visits skip a database round trip.
    const memoKey = `${userId}:${requestedTenantId ?? ''}`
    const memo = tenantMemo.get(memoKey)
    const tenant = memo && Date.now() - memo.at < 8_000
      ? memo.tenant
      : await prisma.tenant.findFirst({
          where: { ownerId: userId, ...(requestedTenantId ? { id: requestedTenantId } : {}) },
          orderBy: { updatedAt: 'desc' },
        })
    if (tenant) tenantMemo.set(memoKey, { at: Date.now(), tenant })
    if (!tenant) throw new NotFoundException('Store not found')
    return tenant
  }
}
