//seltra/backend/src/orders/orders.service.ts
import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { createHmac } from 'crypto'
import { prisma } from '../db'
import { TenantEventsService } from '../internal-ops/events/tenant-events.service'
import { OrderAgentService } from './order-agent.service'
import { decrementStock } from '../store/products.service'
import { createOrderOnce } from './order-once'

/**
 * Prices a cart from the store's own catalogue. The browser only names products and quantities: whatever price or
 * total it sends is ignored, so a shopper can never choose what they pay.
 */
async function priceCartFromCatalogue(tenantId: string, cart: VerifyOrderPayload['cart']) {
  if (!tenantId || !Array.isArray(cart) || !cart.length || cart.length > 50) return null
  const ids = [...new Set(cart.map((line) => String(line?.product?.id ?? '')))].filter(Boolean)
  const products = await prisma.product.findMany({ where: { tenantId, status: 'active', id: { in: ids } }, select: { id: true, name: true, price: true } })
  const byId = new Map(products.map((product) => [product.id, product]))
  const lines: VerifyOrderPayload['cart'] = []
  let totalMinor = 0
  for (const line of cart) {
    const product = byId.get(String(line?.product?.id ?? ''))
    const quantity = Math.trunc(Number(line?.quantity))
    if (!product || !Number.isFinite(quantity) || quantity < 1 || quantity > 999) return null
    totalMinor += Math.round(Number(product.price) * 100) * quantity
    lines.push({ product: { id: product.id, name: product.name, price: product.price.toString() }, quantity })
  }
  if (!Number.isFinite(totalMinor) || totalMinor <= 0) return null
  return { lines, totalMinor }
}

interface VerifyOrderPayload {
  reference: string
  tenantId: string
  customerEmail: string
  customerName?: string
  customerPhone?: string
  cart: Array<{ product: { id: string; name: string; price: string }; quantity: number }>
  totalAmount: number
  currency: string
  callbackUrl?: string
}

@Injectable()
export class OrdersService {
  private readonly paystackSecretKey = process.env.PAYSTACK_SECRET_KEY || ''

  constructor(
    private readonly jwtService: JwtService,
    private readonly tenantEvents: TenantEventsService,
    private readonly orderAgent: OrderAgentService,
  ) {}

  async initialize(payload: VerifyOrderPayload) {
    if (!this.paystackSecretKey) {
      return {
        success: false,
        message: 'Paystack secret key is not configured',
      }
    }

    const priced = await priceCartFromCatalogue(payload.tenantId, payload.cart)
    if (!priced) return { success: false, message: 'Cart does not match this store' }

    const reference =
      payload.reference ||
      `seltra_${payload.tenantId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

    const res = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.paystackSecretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: payload.customerEmail,
        amount: priced.totalMinor,
        currency: payload.currency === 'GHS' ? 'GHS' : 'NGN',
        reference,
        callback_url: payload.callbackUrl,
        metadata: {
          customerName: payload.customerName,
          customerPhone: payload.customerPhone,
          tenantId: payload.tenantId,
          cart: priced.lines.map((item) => ({
            productId: item.product.id,
            productName: item.product.name,
            quantity: item.quantity,
            price: item.product.price,
          })),
        },
      }),
    })

    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.status) {
      return {
        success: false,
        message: data?.message || 'Could not initialize Paystack payment',
        reference,
      }
    }

    return {
      success: true,
      reference,
      authorizationUrl: data.data?.authorization_url,
      accessCode: data.data?.access_code,
    }
  }

  async verifyAndSave(payload: VerifyOrderPayload) {
    // 1. Verify with Paystack. Fail closed: no key, a network error or any mismatch means no order is saved.
    if (!this.paystackSecretKey) return { success: false, message: 'Payment verification is not configured', reference: payload.reference }
    const priced = await priceCartFromCatalogue(payload.tenantId, payload.cart)
    if (!priced) return { success: false, message: 'Cart does not match this store', reference: payload.reference }
    try {
      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(payload.reference)}`,
        {
          headers: {
            Authorization: `Bearer ${this.paystackSecretKey}`,
            'Content-Type': 'application/json',
          },
        },
      )
      const verifyData = await verifyRes.json() as { status?: boolean; data?: { status?: string; reference?: string; amount?: number; currency?: string; metadata?: { tenantId?: string } } }
      const paid = verifyData.data
      if (!verifyRes.ok || !verifyData.status || paid?.status !== 'success' || paid.reference !== payload.reference) {
        return { success: false, message: 'Payment verification failed', reference: payload.reference }
      }
      // The payment must be for this store and for exactly what this cart costs in the store's own catalogue.
      if (paid.metadata?.tenantId !== payload.tenantId || paid.amount !== priced.totalMinor) {
        console.warn(JSON.stringify({ level: 'warn', event: 'order_verify_mismatch', reference: payload.reference, tenantId: payload.tenantId }))
        return { success: false, message: 'Payment does not match this order', reference: payload.reference }
      }
      payload = { ...payload, cart: priced.lines, totalAmount: priced.totalMinor / 100, currency: paid.currency || payload.currency }
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', event: 'order_verify_failed', reference: payload.reference, error: err instanceof Error ? err.message : String(err) }))
      return { success: false, message: 'Payment verification failed', reference: payload.reference }
    }

    // 2. Save order to Postgres
    try {
      const existing = await prisma.order.findFirst({
        where: { paymentRef: payload.reference },
      })
      if (existing) {
        return {
          success: true,
          message: 'Order already confirmed',
          orderId: existing.id,
          reference: payload.reference,
        }
      }

      const { order, created } = await createOrderOnce(payload.reference, {
        tenantId: payload.tenantId,
        customerEmail: payload.customerEmail,
        customerName: payload.customerName || '',
        customerPhone: payload.customerPhone,
        totalAmount: payload.totalAmount,
        currency: payload.currency,
        status: 'pending',
        paymentRef: payload.reference,
          provider: 'paystack',
        items: payload.cart.map((item) => ({
          productId: item.product.id,
          productName: item.product.name,
          quantity: item.quantity,
          price: item.product.price,
        })) as object,
      })
      // The other arrival of the same payment (the browser and the provider's notice) made it first: nothing more to do.
      if (!created) return { success: true, message: 'Order already confirmed', orderId: order.id, reference: payload.reference }
      await decrementStock(order.tenantId, payload.cart.map((item) => ({ productId: item.product.id, quantity: item.quantity })))
      void this.tenantEvents.recordForTenant(order.tenantId, 'order_placed', {
        orderId: order.id,
        reference: payload.reference,
        amount: order.totalAmount.toString(),
        customerEmail: order.customerEmail,
        customerName: order.customerName,
      })
      void this.orderAgent.onOrderCreated(order, 'paystack').catch(() => null)

      return {
        success: true,
        message: 'Order confirmed',
        orderId: order.id,
        reference: payload.reference,
      }
    } catch (err) {
      console.error('[OrdersService] Failed to save order:', err)
      return { success: false, message: 'Order save failed', reference: payload.reference }
    }
  }

  /** Confirm a storefront checkout from Paystack's server response, never client totals. */
  async confirmStorefrontCheckout(reference: string, tenantId: string) {
    if (!this.paystackSecretKey) return { success: false, message: 'Paystack is not configured', reference }
    const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${this.paystackSecretKey}`, 'Content-Type': 'application/json' },
    })
    const payload = await response.json().catch(() => null) as {
      status?: boolean
      message?: string
      data?: { status?: string; reference?: string; amount?: number; currency?: string; customer?: { email?: string }; metadata?: { tenantId?: string; customerName?: string; customerPhone?: string; cart?: Array<{ productId?: string; productName?: string; quantity?: number; price?: string }> } }
    } | null
    const payment = payload?.data
    if (!response.ok || !payload?.status || payment?.status !== 'success' || payment.reference !== reference) {
      return { success: false, message: payload?.message || 'Payment verification failed', reference }
    }
    if (payment.metadata?.tenantId !== tenantId || !payment.customer?.email || !Array.isArray(payment.metadata.cart) || !payment.metadata.cart.length) {
      return { success: false, message: 'Payment does not match this store checkout', reference }
    }
    const cart = payment.metadata.cart.map((line) => ({
      product: { id: String(line.productId || ''), name: String(line.productName || ''), price: String(line.price || '') },
      quantity: Number(line.quantity),
    }))
    if (cart.some((line) => !line.product.id || !Number.isInteger(line.quantity) || line.quantity < 1 || !Number.isFinite(Number(line.product.price)))) {
      return { success: false, message: 'Payment metadata is invalid', reference }
    }
    const expectedAmount = Math.round(cart.reduce((sum, line) => sum + Number(line.product.price) * line.quantity, 0) * 100)
    if (expectedAmount !== payment.amount) return { success: false, message: 'Paid amount does not match the checkout', reference }
    const result = await this.verifyAndSave({
      reference,
      tenantId,
      customerEmail: payment.customer.email,
      customerName: payment.metadata.customerName,
      customerPhone: payment.metadata.customerPhone,
      cart,
      totalAmount: payment.amount / 100,
      currency: payment.currency || 'GHS',
    })
    return { ...result, reference }
  }

  async handleWebhook(body: unknown, signature?: string) {
    if (!this.paystackSecretKey) return { received: true }

    const expected = createHmac('sha512', this.paystackSecretKey)
      .update(JSON.stringify(body))
      .digest('hex')

    if (signature !== expected) {
      return { received: false, message: 'Invalid signature' }
    }

    const event = body as {
      event?: string
      data?: {
        reference?: string
        status?: string
        customer?: { email?: string }
        amount?: number
        currency?: string
        metadata?: {
          tenantId?: string
          customerName?: string
          cart?: VerifyOrderPayload['cart']
        }
      }
    }

    if (event.event === 'charge.success' && event.data?.status === 'success') {
      const tenantId = event.data.metadata?.tenantId
      const cart = event.data.metadata?.cart
      if (tenantId && cart && event.data.reference && event.data.customer?.email) {
        await this.verifyAndSave({
          reference: event.data.reference,
          tenantId,
          customerEmail: event.data.customer.email,
          customerName: event.data.metadata?.customerName,
          cart,
          totalAmount: (event.data.amount || 0) / 100,
          currency: event.data.currency || 'GHS',
        })
      }
    }

    return { received: true }
  }

  async listOrders(
    authorization: string | undefined,
    opts: { tenantId?: string; page: number; perPage: number; status?: string },
  ) {
    const tenantId = await this.resolveTenantId(authorization, opts.tenantId)
    const page = Math.max(1, opts.page)
    const perPage = Math.min(100, Math.max(1, opts.perPage))
    const where = {
      tenantId,
      merchantAmount: { not: null },
      ...(opts.status ? { status: opts.status } : {}),
    }
    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      prisma.order.count({ where }),
    ])

    return {
      data: orders.map((order) => ({ ...order, items: this.parseItems(order.items) })),
      total,
      page,
      perPage,
    }
  }

  async getOrder(
    authorization: string | undefined,
    orderId: string,
    requestedTenantId?: string,
    reference?: string,
  ) {
    if (reference) {
      const order = await prisma.order.findFirst({ where: { paymentRef: reference } })
      if (!order) throw new NotFoundException('Order not found')
      return { ...order, items: this.parseItems(order.items) }
    }

    const tenantId = await this.resolveTenantId(authorization, requestedTenantId)
    const order = await prisma.order.findFirst({ where: { id: orderId, tenantId } })
    if (!order) throw new NotFoundException('Order not found')
    return { ...order, items: this.parseItems(order.items) }
  }

  async getOrderByReference(reference: string) {
    const order = await prisma.order.findFirst({ where: { paymentRef: reference } })
    if (!order) throw new NotFoundException('Order not found')
    return { ...order, items: this.parseItems(order.items) }
  }

  async updateStatus(
    authorization: string | undefined,
    orderId: string,
    status: string,
    requestedTenantId?: string,
  ) {
    const allowed = ['pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded']
    if (!allowed.includes(status)) throw new UnauthorizedException('Invalid order status')
    const tenantId = await this.resolveTenantId(authorization, requestedTenantId)
    const order = await prisma.order.findFirst({ where: { id: orderId, tenantId } })
    if (!order) throw new NotFoundException('Order not found')
    const timeline = Array.isArray(order.timeline) ? order.timeline : []
    const updated = await prisma.order.update({
      where: { id: orderId },
      data: {
        status,
        timeline: [...timeline, { status, at: new Date().toISOString(), by: 'merchant' }],
        fulfilledBy: status === 'delivered' ? 'merchant' : order.fulfilledBy,
      },
    })
    void this.tenantEvents.recordForTenant(updated.tenantId, 'order_status_updated', {
      orderId: updated.id,
      status,
      customerEmail: updated.customerEmail,
      customerName: updated.customerName,
    })
    void this.orderAgent.onStatusUpdated(updated).catch(() => null)
    return updated
  }

  private parseItems(items: unknown) {
    return Array.isArray(items) ? items : []
  }

  private async resolveTenantId(authorization?: string, requestedTenantId?: string) {
    const userId = await this.userIdFromAuth(authorization)
    if (requestedTenantId) {
      const tenant = await prisma.tenant.findFirst({ where: { id: requestedTenantId, ownerId: userId } })
      if (!tenant) throw new NotFoundException('Store not found')
      return tenant.id
    }
    const tenant = await prisma.tenant.findFirst({
      where: { ownerId: userId },
      orderBy: { updatedAt: 'desc' },
    })
    if (!tenant) throw new NotFoundException('No store found for this merchant')
    return tenant.id
  }

  private async userIdFromAuth(authorization?: string) {
    const token = authorization?.replace(/^Bearer\s+/i, '')
    if (!token) throw new UnauthorizedException('Missing bearer token')
    try {
      const payload = await this.jwtService.verifyAsync<{ sub: string }>(token, {
        secret: process.env.JWT_SECRET || 'change-me',
      })
      return payload.sub
    } catch {
      throw new UnauthorizedException('Invalid bearer token')
    }
  }
}
