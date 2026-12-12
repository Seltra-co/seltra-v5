import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { randomUUID } from 'crypto'
import { DeploymentStatus, prisma } from '../db'
import { OrdersService } from '../orders/orders.service'
import { activeProvider, isStorefrontReference, PaymentService } from '../payment/payment.service'
import { StorefrontCheckoutDto } from './storefront.dto'
import { deliveryRulesFromMessages, describeDeliveryRules, quoteDelivery, type DeliveryRules } from './delivery-rules'

type RateBucket = { count: number; resetAt: number }

/** Generated apps read the payment address under different names; every one of them gets it. */
export function paymentUrlFields(url: string) {
  return { url, checkoutUrl: url, paymentUrl: url, redirectUrl: url, authorizationUrl: url, authorization_url: url }
}

/** Only a web address can be a return address: https, or http on this machine during development. */
export function safeReturnUrl(value?: string): string | undefined {
  if (!value || value.length > 2048) return undefined
  try {
    const url = new URL(value)
    if (url.username || url.password) return undefined
    if (url.protocol === 'https:') return url.toString()
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)) return url.toString()
  } catch { /* not a URL */ }
  return undefined
}

@Injectable()
export class StorefrontService {
  private readonly checkoutBuckets = new Map<string, RateBucket>()

  constructor(private readonly orders: OrdersService, private readonly payments: PaymentService) {}

  async getStore(slug: string) {
    const tenant = await this.findTenant(slug)
    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      businessType: tenant.businessType,
      country: tenant.country,
      currency: 'GHS',
      fulfillment: {
        mode: tenant.fulfillmentMode,
        contactPhone: tenant.contactPhone,
        pickupAddress: tenant.pickupAddress,
        pickupInstructions: tenant.pickupInstructions,
        deliveryDays: tenant.deliveryDays,
        deliveryEstimate: tenant.deliveryEstimate,
        deliveryFeeNote: tenant.deliveryFeeNote,
        tiers: tenant.deliveryTiers,
        /** The store's own delivery pricing, as applied at checkout. Stores should read the fee from here or from delivery-quote, not hardcode it. */
        rules: await this.deliveryRulesFor(tenant),
        summary: describeDeliveryRules(await this.deliveryRulesFor(tenant)),
      },
    }
  }

  /**
   * The store's delivery pricing: what the merchant saved, otherwise what they told Seltra while planning or in later
   * chat (read from their own messages, newest first, then saved so it is not read again).
   */
  async deliveryRulesFor(tenant: { id: string; deliveryRules?: unknown }): Promise<DeliveryRules | null> {
    const saved = tenant.deliveryRules as DeliveryRules | null | undefined
    if (saved && typeof saved === 'object' && (saved as DeliveryRules).source === 'merchant') return saved
    try {
      const conversations = await prisma.conversation.findMany({ where: { storeId: tenant.id }, select: { id: true }, take: 20 }).catch(() => [])
      if (conversations.length) {
        const messages = await prisma.message.findMany({
          where: { conversationId: { in: conversations.map((c) => c.id) }, role: 'user' },
          orderBy: { createdAt: 'desc' },
          take: 40,
          select: { content: true },
        }).catch(() => [])
        const derived = deliveryRulesFromMessages(messages.map((m) => m.content))
        if (derived) {
          if (JSON.stringify({ ...derived, updatedAt: undefined }) !== JSON.stringify({ ...(saved ?? {}), updatedAt: undefined })) {
            await prisma.tenant.update({ where: { id: tenant.id }, data: { deliveryRules: { ...derived, updatedAt: new Date().toISOString() } as unknown as object } }).catch(() => null)
          }
          return derived
        }
      }
    } catch {
      // Reading the merchant's chat must never block a checkout: fall back to whatever was saved.
    }
    return saved && typeof saved === 'object' ? saved : null
  }

  /** What delivery would cost for a basket, using the store's own rules. Generated pages show this, checkout charges it. */
  async deliveryQuote(slug: string, subtotal: number, town?: string, address?: string) {
    const tenant = await this.findTenant(slug)
    const rules = await this.deliveryRulesFor(tenant)
    const safeSubtotal = Number.isFinite(subtotal) && subtotal >= 0 ? subtotal : 0
    const quote = quoteDelivery(rules, { subtotal: safeSubtotal, town, address })
    return { ...quote, currency: 'GHS', subtotal: safeSubtotal, total: Number((safeSubtotal + quote.fee).toFixed(2)), summary: describeDeliveryRules(rules), rules }
  }

  async getProducts(slug: string, category?: string) {
    const tenant = await this.findTenant(slug)
    const rows = await prisma.product.findMany({
      where: { tenantId: tenant.id, status: 'active', ...(category ? { category } : {}) },
      select: {
        id: true, name: true, slug: true, description: true, price: true, compareAtPrice: true, currency: true,
        category: true, sku: true, tags: true, trackInventory: true, quantity: true, seoTitle: true, seoDescription: true,
        images: { select: { id: true, url: true, isPrimary: true, alt: true }, orderBy: { position: 'asc' } },
        variants: { select: { id: true, name: true, value: true, sku: true, price: true, quantity: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    })
    return rows.map(({ trackInventory, quantity, compareAtPrice, variants, ...product }) => ({
      ...product,
      price: product.price.toString(),
      compareAtPrice: compareAtPrice?.toString() ?? null,
      // Stock is exposed as availability, not as the merchant's exact inventory count.
      inStock: !trackInventory || (quantity ?? 0) > 0,
      variants: variants.map((v) => ({ ...v, price: v.price?.toString() ?? null, quantity: undefined, inStock: !trackInventory || v.quantity == null || v.quantity > 0 })),
    }))
  }

  async getCategories(slug: string) {
    const tenant = await this.findTenant(slug)
    const [categories, counts] = await Promise.all([
      prisma.category.findMany({ where: { tenantId: tenant.id }, orderBy: { name: 'asc' } }),
      prisma.product.groupBy({ by: ['category'], where: { tenantId: tenant.id, status: 'active' }, _count: { _all: true } }),
    ])
    const countByName = new Map(counts.filter((row) => row.category).map((row) => [row.category!, row._count._all]))
    return categories.map((category) => ({ ...category, productCount: countByName.get(category.name) ?? 0 }))
  }

  async getShipping(slug: string) {
    const tenant = await this.findTenant(slug)
    const [zones, deliveryTiers] = await Promise.all([
      prisma.shippingZone.findMany({ where: { tenantId: tenant.id }, select: { id: true, name: true, deliveryTime: true, fee: true, metadata: true } }),
      Promise.resolve(tenant.deliveryTiers),
    ])
    return { fulfillmentMode: tenant.fulfillmentMode, zones, deliveryTiers, deliveryDays: tenant.deliveryDays, deliveryEstimate: tenant.deliveryEstimate }
  }

  async checkout(slug: string, payload: StorefrontCheckoutDto, clientKey: string, origin?: string) {
    this.enforceCheckoutRate(slug, clientKey)
    if (!payload.items.length || payload.items.length > 50) throw new BadRequestException('Checkout requires between 1 and 50 line items')
    const tenant = await this.findTenant(slug)
    const ids = [...new Set(payload.items.map((line) => line.productId))]
    // Some generated apps send the product's slug from their planned catalog instead of its id: accept either, in this store only.
    const products = await prisma.product.findMany({ where: { tenantId: tenant.id, status: 'active', OR: [{ id: { in: ids } }, { slug: { in: ids } }] }, select: { id: true, slug: true, name: true, price: true, currency: true, trackInventory: true, quantity: true } })
    const byId = new Map<string, (typeof products)[number]>()
    for (const product of products) if (product.slug) byId.set(product.slug, product)
    for (const product of products) byId.set(product.id, product)
    if (ids.some((id) => !byId.has(id))) throw new BadRequestException('One or more products are unavailable')
    for (const line of payload.items) {
      const product = byId.get(line.productId)!
      if (product.trackInventory && (product.quantity ?? 0) < line.quantity) throw new BadRequestException(`"${product.name}" is out of stock or has fewer than ${line.quantity} available`)
    }
    const cart = payload.items.map((line) => {
      const product = byId.get(line.productId)!
      return { product: { id: product.id, name: product.name, price: product.price.toString() }, quantity: line.quantity }
    })
    const productsTotal = cart.reduce((sum, line) => sum + Number(line.product.price) * line.quantity, 0)
    if (!Number.isFinite(productsTotal) || productsTotal <= 0) throw new BadRequestException('Invalid checkout total')
    // Delivery is priced here, from the store's own rules and the address, so the amount charged is the amount the customer was shown.
    const delivery = quoteDelivery(await this.deliveryRulesFor(tenant), { subtotal: productsTotal, town: payload.delivery?.town, address: payload.delivery?.address })
    const totalAmount = productsTotal + delivery.fee
    const currencies = new Set(products.map((product) => product.currency))
    if (currencies.size !== 1) throw new BadRequestException('Products with different currencies cannot be checked out together')
    const currency = products[0].currency.toUpperCase()
    if (currency !== 'GHS' && currency !== 'NGN') throw new BadRequestException(`Checkout is not available for ${currency} yet`)
    const totals = { totalAmount: Number(totalAmount.toFixed(2)), subtotal: Number(productsTotal.toFixed(2)), deliveryFee: delivery.fee, currency, items: cart.map(({ product, quantity }) => ({ productId: product.id, name: product.name, unitPrice: product.price, quantity })) }
    if (activeProvider() === 'moolre') {
      const started = await this.payments.startStorefrontMoolreCheckout({
        tenantId: tenant.id,
        storeSlug: tenant.slug,
        cart: cart.map(({ product, quantity }) => ({ productId: product.id, productName: product.name, quantity, price: product.price })),
        totalAmount: totals.totalAmount,
        shippingFee: delivery.fee,
        shippingTown: payload.delivery?.town,
        shippingAddress: payload.delivery?.address,
        currency,
        customerEmail: payload.customerEmail,
        customerName: payload.customerName,
        customerPhone: payload.customerPhone,
        returnUrl: safeReturnUrl(payload.callbackUrl) ?? safeReturnUrl(origin),
      })
      return { success: true, provider: 'moolre', reference: started.reference, orderId: started.orderId, ...paymentUrlFields(started.url), ...totals }
    }
    const result = await this.orders.initialize({
      reference: `seltra_${tenant.id}_${randomUUID()}`,
      tenantId: tenant.id,
      customerEmail: payload.customerEmail,
      customerName: payload.customerName,
      customerPhone: payload.customerPhone,
      cart,
      totalAmount: Number(totalAmount.toFixed(2)),
      currency,
      callbackUrl: payload.callbackUrl,
    })
    return { ...result, provider: 'paystack', ...(result.authorizationUrl ? paymentUrlFields(result.authorizationUrl) : {}), ...totals }
  }

  async confirmCheckout(slug: string, reference: string) {
    const tenant = await this.findTenant(slug)
    if (isStorefrontReference(reference)) return this.payments.confirmStorefrontMoolre(reference, tenant.id)
    return this.orders.confirmStorefrontCheckout(reference, tenant.id)
  }

  async getOrder(slug: string, orderId: string, email: string) {
    const tenant = await this.findTenant(slug)
    const normalizedEmail = email.trim().toLowerCase()
    if (!normalizedEmail || normalizedEmail.length > 254 || !normalizedEmail.includes('@')) throw new BadRequestException('A valid checkout email is required')
    const order = await prisma.order.findFirst({
      where: { id: orderId, tenantId: tenant.id, customerEmail: { equals: normalizedEmail, mode: 'insensitive' } },
      select: { id: true, status: true, totalAmount: true, currency: true, items: true, createdAt: true, updatedAt: true, trackingNumber: true },
    })
    if (!order) throw new NotFoundException('Order not found')
    return { ...order, totalAmount: order.totalAmount.toString(), items: Array.isArray(order.items) ? order.items : [] }
  }

  private async findTenant(slug: string) {
    const select = {
        id: true, name: true, slug: true, businessType: true, country: true,
        status: true, fulfillmentMode: true, contactPhone: true, pickupAddress: true,
        pickupInstructions: true, deliveryDays: true, deliveryEstimate: true,
        deliveryFeeNote: true, deliveryTiers: true, deliveryRules: true,
    } as const
    let tenant = await prisma.tenant.findUnique({ where: { slug }, select })
    if (!tenant) {
      // A renamed site's earlier bundles still call its old address: resolve it through its deployment history.
      const earlier = await prisma.deployment.findFirst({ where: { slug, status: DeploymentStatus.LIVE }, orderBy: { createdAt: 'desc' }, select: { tenantId: true } })
      if (earlier) tenant = await prisma.tenant.findUnique({ where: { id: earlier.tenantId }, select })
    }
    if (!tenant || tenant.status !== 'active') throw new NotFoundException('Store not found')
    return tenant
  }

  private enforceCheckoutRate(slug: string, clientKey: string) {
    const now = Date.now()
    const key = `${slug}:${clientKey.slice(0, 100)}`
    const bucket = this.checkoutBuckets.get(key)
    if (!bucket || bucket.resetAt <= now) {
      this.checkoutBuckets.set(key, { count: 1, resetAt: now + 60_000 })
      if (this.checkoutBuckets.size > 10_000) {
        for (const [entry, value] of this.checkoutBuckets) if (value.resetAt <= now) this.checkoutBuckets.delete(entry)
      }
      return
    }
    if (bucket.count >= 10) throw new HttpException('Please wait before trying checkout again', HttpStatus.TOO_MANY_REQUESTS)
    bucket.count += 1
  }
}
