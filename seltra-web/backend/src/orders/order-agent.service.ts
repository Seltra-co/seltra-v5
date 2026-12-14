//orders/order-agent.service.ts
import { Injectable } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { MoolreService } from '../payment/moolre.service'
import { TenantEventsService } from '../internal-ops/events/tenant-events.service'
import { AgentEventsService } from '../agent/agent-events.service'
import { ResendService } from '../resend/resend.service'
import { seltraFrontendUrl } from '../common/public-urls'

type OrderForAgent = {
  id: string
  tenantId: string
  customerName?: string | null
  customerEmail: string
  customerPhone?: string | null
  totalAmount: Prisma.Decimal
  currency: string
  status: string
  paystackRef?: string | null
  items?: unknown
  shippingFee?: Prisma.Decimal | number | null
  shippingAddress?: string | null
  shippingCity?: string | null
}

@Injectable()
export class OrderAgentService {
  constructor(
    private readonly moolre: MoolreService,
    private readonly tenantEvents: TenantEventsService,
    private readonly agentEvents: AgentEventsService,
    private readonly resend: ResendService,
  ) {}

  async onOrderCreated(order: OrderForAgent, provider?: string) {
    const amount = `${order.currency} ${order.totalAmount.toString()}`
    const customer = order.customerName || order.customerEmail

    await this.record(order.tenantId, 'order.created', 'ORDER_CREATED', { orderId: order.id, amount, customer, provider })
  }

  async onPaymentConfirmed(order: OrderForAgent, provider?: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: order.tenantId }, include: { owner: { include: { application: true } } } })
    const amount = `${order.currency} ${Number(order.totalAmount).toFixed(2)}`
    const customer = order.customerName || order.customerEmail
    const storeName = tenant?.name || 'this store'
    const shortRef = order.paystackRef ? ` Ref ${order.paystackRef.slice(-8).toUpperCase()}.` : ''
    const merchantMessage = `New paid order on ${storeName}: ${amount} from ${customer}.${shortRef} Open Seltra to fulfil it.`
    const customerMessage = `Payment received: ${amount}. Your order from ${storeName} is confirmed and being prepared.${shortRef} Powered by Seltra.`
    const merchantPhone = tenant?.owner?.application?.phone || tenant?.contactPhone

    // Each channel is independent: one failing (no SMS credit, no email key) never stops the others.
    const results = await Promise.allSettled([
      this.moolre.sendSms({ to: merchantPhone, message: merchantMessage }),
      this.moolre.sendSms({ to: order.customerPhone, message: customerMessage }),
      // Replies to the receipt reach the merchant, who fulfils the order.
      this.resend.sendOrderConfirmation({ ...this.emailBase(order, storeName, tenant?.slug), to: order.customerEmail, replyTo: tenant?.owner?.email }),
      this.resend.sendNewOrderAlert({
        ...this.emailBase(order, storeName, tenant?.slug),
        to: tenant?.owner?.email || '',
        // Opens Orders on this store, even when the merchant last had another store open.
        dashboardUrl: `${seltraFrontendUrl()}/dashboard?section=orders&store=${encodeURIComponent(order.tenantId)}`,
        customerEmail: order.customerEmail,
        customerPhone: order.customerPhone,
        deliveryAddress: [order.shippingAddress, order.shippingCity].filter(Boolean).join(', ') || null,
      }),
    ])
    const outcome = (index: number) => {
      const result = results[index]
      if (result.status === 'rejected') return 'error'
      const value = result.value as { success?: boolean; skipped?: boolean } | undefined
      return value && typeof value === 'object' && 'success' in value ? (value.skipped ? 'skipped' : value.success ? 'sent' : 'failed') : 'sent'
    }
    console.log(JSON.stringify({ level: 'info', event: 'order_paid_notified', orderId: order.id, merchantSms: outcome(0), customerSms: outcome(1), customerEmail: outcome(2), merchantEmail: outcome(3) }))
    await this.record(order.tenantId, 'payment.completed', 'PAYMENT_COMPLETED', {
      orderId: order.id,
      amount,
      provider,
    })
  }

  async onStatusUpdated(order: OrderForAgent) {
    const message = `Your order is now ${order.status}.`
    await this.moolre.sendSms({ to: order.customerPhone, message }).catch(() => null)
    await this.record(order.tenantId, 'order.status.updated', 'ORDER_STATUS_UPDATED', { orderId: order.id, status: order.status })
  }

  @Cron(CronExpression.EVERY_HOUR)
  async remindPendingOrders() {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const orders = await prisma.order.groupBy({
      by: ['tenantId'],
      where: {
        status: 'pending',
        createdAt: { lt: cutoff },
        OR: [{ lastReminderAt: null }, { lastReminderAt: { lt: cutoff } }],
      },
      _count: { _all: true },
    })

    for (const group of orders) {
      const tenant = await prisma.tenant.findUnique({ where: { id: group.tenantId }, include: { owner: { include: { application: true } } } })
      const message = `Reminder: you have ${group._count._all} pending orders waiting in Seltra.`
      await this.moolre.sendSms({ to: tenant?.owner?.application?.phone, message }).catch(() => null)
      await this.tenantEvents.recordForTenant(group.tenantId, 'order_reminder', {
        count: group._count._all,
        message,
      })
      await this.record(group.tenantId, 'order.reminder', 'SEND_REMINDER', { count: group._count._all })
      await prisma.order.updateMany({ where: { tenantId: group.tenantId, status: 'pending', createdAt: { lt: cutoff } }, data: { lastReminderAt: new Date() } })
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_8AM)
  async dailySalesSummary() {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const rows = await prisma.order.groupBy({
      by: ['tenantId', 'currency'],
      where: { merchantAmount: { not: null }, createdAt: { gte: start } },
      _sum: { merchantAmount: true },
      _count: { _all: true },
    })
    for (const row of rows) {
      const tenant = await prisma.tenant.findUnique({ where: { id: row.tenantId }, include: { owner: { include: { application: true } } } })
      const revenue = row._sum.merchantAmount?.toString() ?? '0.00'
      const message = `Daily Seltra sales: ${row._count._all} sales today. Revenue ${row.currency} ${Number(revenue).toFixed(2)}.`
      await this.moolre.sendSms({ to: tenant?.owner?.application?.phone, message }).catch(() => null)
      await this.tenantEvents.recordForTenant(row.tenantId, 'sales_summary', {
        sales: row._count._all,
        revenue,
        currency: row.currency,
      })
      await this.record(row.tenantId, 'sales.summary', 'DAILY_SALES_SUMMARY', { sales: row._count._all, revenue })
    }
  }

  private emailBase(order: OrderForAgent, storeName: string, slug?: string | null) {
    const lines = Array.isArray(order.items) ? order.items as Array<Record<string, unknown>> : []
    const isDelivery = (line: Record<string, unknown>) => String(line.productId ?? '').startsWith('delivery:')
    // Delivery is its own line, so the items plus delivery add up to the total the customer paid.
    const deliveryLine = lines.find(isDelivery)
    const deliveryFee = order.shippingFee != null && Number(order.shippingFee) > 0
      ? Number(order.shippingFee).toFixed(2)
      : deliveryLine && Number.isFinite(Number(deliveryLine.price)) ? Number(deliveryLine.price).toFixed(2) : null
    const items = lines
      .filter((line) => !isDelivery(line))
      .map((line) => {
        const product = (line.product && typeof line.product === 'object' ? line.product : {}) as Record<string, unknown>
        const name = String(line.productName ?? line.name ?? product.name ?? 'Item')
        const price = line.price ?? line.unitPrice ?? product.price
        return { name, quantity: Number(line.quantity) || 1, price: price != null && Number.isFinite(Number(price)) ? Number(price).toFixed(2) : undefined }
      })
    const root = process.env.SELTRA_ROOT_DOMAIN || 'seltra.co'
    return {
      storeName,
      customerName: order.customerName,
      amount: Number(order.totalAmount).toFixed(2),
      currency: order.currency,
      reference: order.paystackRef,
      items,
      deliveryFee,
      paidAt: new Date(),
      storeUrl: slug && process.env.NODE_ENV === 'production' ? `https://${slug}.${root}` : null,
    }
  }

  private async record(tenantId: string, type: string, action: string, payload: object) {
    await this.agentEvents.emit({
      tenantId,
      agent: 'OrderAgent',
      type,
      action,
      payload: payload as Prisma.InputJsonValue,
    }).catch(() => null)
  }
}
