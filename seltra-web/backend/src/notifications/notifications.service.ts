import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { prisma } from '../db'

type NotificationMeta = Record<string, unknown>

const UPDATE_COPY: Record<string, { title: string; body: string }> = {
  payments_moolre: {
    title: 'Update: publish your store to activate payment access',
    body: 'Customers can now pay with mobile money and card through Seltra Payments. Publish your store to switch it on for your live site.',
  },
  default: { title: 'Update available', body: 'Publish your store to bring this update to your live site.' },
}

@Injectable()
export class NotificationsService {
  constructor(private readonly jwtService: JwtService) {}

  async list(authorization?: string, tenantId?: string) {
    const userId = await this.userIdFromAuth(authorization)
    if (tenantId) {
      const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, ownerId: userId }, select: { id: true } })
      if (!tenant) throw new NotFoundException('Store not found')
    }
    const notifications = await prisma.userNotification.findMany({
      where: { userId, ...(tenantId ? { OR: [{ tenantId }, { tenantId: null }] } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })

    const views = notifications.map((notification) => {
      const meta = (notification.meta ?? {}) as NotificationMeta
      const rawAmount = typeof meta.amount === 'string' || typeof meta.amount === 'number' ? meta.amount : undefined
      const amount = rawAmount !== undefined ? Number(rawAmount).toFixed(2) : undefined
      const currency = typeof meta.currency === 'string' ? meta.currency : 'GHS'
      const customer = typeof meta.customerName === 'string'
        ? meta.customerName
        : typeof meta.customerEmail === 'string'
          ? meta.customerEmail
          : 'Customer'

      if (notification.type === 'order_placed') {
        return {
          id: notification.id,
          type: 'order',
          title: 'New order',
          body: `${customer} placed an order${amount ? ` for ${currency} ${amount}` : ''}.`,
          createdAt: notification.createdAt,
          readAt: notification.readAt,
          tenantId: notification.tenantId,
          meta,
        }
      }

      if (notification.type === 'payment_received') {
        return {
          id: notification.id,
          type: 'payment',
          title: 'Payment received',
          body: `${customer} completed a payment${amount ? ` of ${currency} ${amount}` : ''}.`,
          createdAt: notification.createdAt,
          readAt: notification.readAt,
          tenantId: notification.tenantId,
          meta,
        }
      }

      if (notification.type === 'login') {
        return {
          id: notification.id,
          type: 'security',
          title: 'Merchant login',
          body: `A dashboard login was recorded${typeof meta.email === 'string' ? ` for ${meta.email}` : ''}.`,
          createdAt: notification.createdAt,
          readAt: notification.readAt,
          tenantId: notification.tenantId,
          meta,
        }
      }

      if (notification.type === 'order_status_updated') {
        return {
          id: notification.id,
          type: 'order',
          title: 'Order status updated',
          body: `Order ${typeof meta.orderId === 'string' ? meta.orderId.slice(0, 8) : ''} moved to ${meta.status ?? 'a new status'}.`,
          createdAt: notification.createdAt,
          readAt: notification.readAt,
          tenantId: notification.tenantId,
          meta,
        }
      }

      const money = amount ? `${currency} ${amount}` : 'your earnings'
      const number = typeof meta.number === 'string' ? ` ${meta.number}` : ''
      const copy: Partial<Record<string, [string, string, string]>> = {
        disbursement_requested: ['payout', 'Payout requested', `A code was sent to confirm a payout of ${money}.`],
        disbursement_paid: ['payout', 'Payout sent', `${money} is on its way to your payout account.`],
        invoice_created: ['invoice', 'Invoice created', `Invoice${number} is ready to send.`],
        invoice_sent: ['invoice', 'Invoice sent', `Invoice${number} was sent to ${customer}.`],
        invoice_paid: ['payment', 'Invoice paid', `Invoice${number} was paid${amount ? `: ${currency} ${amount}` : ''}.`],
        product_added: ['product', 'Product added', typeof meta.name === 'string' ? `${meta.name} is in your catalogue.` : 'A product was added to your catalogue.'],
        order_reminder: ['order', 'Orders waiting', 'Some paid orders still need to be sent out.'],
        settings_changed: ['announcement', 'Store settings saved', 'Your store settings were updated.'],
      }
      const [type, title, body] = copy[notification.type]
        ?? ['announcement', notification.type.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()), 'Seltra updated your workspace.']
      return {
        id: notification.id,
        type,
        title,
        body,
        createdAt: notification.createdAt,
        readAt: notification.readAt,
        tenantId: notification.tenantId,
        meta,
      }
    })
    // The dashboard picks each icon from the activity itself.
    return views.map((view, index) => ({ ...view, event: notifications[index].type }))
  }

  async markAllRead(authorization?: string, tenantId?: string) {
    const userId = await this.userIdFromAuth(authorization)
    if (tenantId) {
      const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, ownerId: userId }, select: { id: true } })
      if (!tenant) throw new NotFoundException('Store not found')
    }
    await prisma.userNotification.updateMany({
      where: { userId, ...(tenantId ? { OR: [{ tenantId }, { tenantId: null }] } : {}) , readAt: null },
      data: { readAt: new Date() },
    })
    return { success: true }
  }

  /**
   * Platform updates waiting for the merchant to publish (for example Seltra Payments). A notice stays until the
   * merchant dismisses it or the app goes LIVE after the notice was created; then it vanishes by itself.
   */
  async updates(authorization?: string, tenantId?: string) {
    const userId = await this.userIdFromAuth(authorization)
    const notices = await prisma.appUpdateNotice.findMany({
      where: { dismissedAt: null, tenantApp: { tenant: { ownerId: userId, ...(tenantId ? { id: tenantId } : {}) } } },
      select: { id: true, kind: true, createdAt: true, tenantAppId: true, tenantApp: { select: { name: true, tenantId: true } } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    })
    if (!notices.length) return []
    const published = await prisma.deployment.findMany({
      where: { tenantAppId: { in: notices.map((n) => n.tenantAppId) }, status: { in: ['LIVE', 'SUPERSEDED'] }, liveAt: { not: null } },
      select: { tenantAppId: true, liveAt: true },
    })
    return notices
      .filter((notice) => !published.some((d) => d.tenantAppId === notice.tenantAppId && d.liveAt! > notice.createdAt))
      .map((notice) => ({ id: notice.id, kind: notice.kind, tenantId: notice.tenantApp.tenantId, appName: notice.tenantApp.name, ...UPDATE_COPY[notice.kind] ?? UPDATE_COPY.default, createdAt: notice.createdAt }))
  }

  async dismissUpdate(authorization: string | undefined, id: string) {
    const userId = await this.userIdFromAuth(authorization)
    const result = await prisma.appUpdateNotice.updateMany({
      where: { id, dismissedAt: null, tenantApp: { tenant: { ownerId: userId } } },
      data: { dismissedAt: new Date() },
    })
    return { success: result.count === 1 }
  }

  /** The signed-in merchant's id (used by the live stream, which answers before any database read). */
  userIdFor(authorization?: string) {
    return this.userIdFromAuth(authorization)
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
