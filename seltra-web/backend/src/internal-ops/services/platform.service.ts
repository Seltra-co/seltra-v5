//services/platform.service.ts
// Row-level feeds for the Ops platform pages (orders, payments, retention, features, AI, system health, events, domains).
// Field names are snake_case on purpose: the Ops pages were built against that shape, so they only swap the data source.
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { prisma } from '../../db'
import { DashboardService } from './dashboard.service'

const PAID = new Set(['paid', 'completed', 'processing', 'shipped', 'delivered', 'fulfilled'])
const FAILED = new Set(['failed', 'cancelled', 'canceled', 'abandoned', 'refunded'])

// Ops groups every order into paid / pending / failed.
export function opsOrderStatus(status: string | null | undefined): 'paid' | 'pending' | 'failed' {
  const s = (status ?? '').toLowerCase()
  if (PAID.has(s)) return 'paid'
  if (FAILED.has(s)) return 'failed'
  return 'pending'
}

type HealthSample = { service: string; status: string; latency_ms: number; error_rate: number; note: string | null; checked_at: string }
const HISTORY_LIMIT = 600
const NOTES: Record<string, string> = {
  agent: 'No AI activity in 15 minutes',
  payments: 'No payments in 24 hours',
  storefront: 'Storefront check not set up',
}
const SAMPLE_EVERY_MS = 60_000

@Injectable()
export class PlatformService implements OnModuleInit, OnModuleDestroy {
  // Health history is kept in memory (about 2 hours at one sample a minute). It restarts empty when the backend restarts.
  private readonly history: HealthSample[] = []
  private timer?: NodeJS.Timeout

  constructor(private readonly dashboard: DashboardService) {}

  onModuleInit() {
    void this.sample()
    this.timer = setInterval(() => void this.sample(), SAMPLE_EVERY_MS)
    this.timer.unref?.()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  async orders(limit: number) {
    const rows = await prisma.order.findMany({
      take: limit,
      orderBy: { createdAt: 'desc' },
      include: { tenant: { select: { id: true, name: true, slug: true } } },
    })
    return rows.map((o) => ({
      id: o.id,
      merchant_id: o.tenantId,
      merchants: { name: o.tenant.name, slug: o.tenant.slug },
      customer_name: o.customerName ?? o.customerEmail,
      total_amount: Number(o.totalAmount),
      seltra_fee: o.seltraFee == null ? 0 : Number(o.seltraFee),
      currency: o.currency,
      status: opsOrderStatus(o.status),
      raw_status: o.status,
      provider: o.provider,
      payment_ref: o.paymentRef,
      created_at: o.createdAt.toISOString(),
    }))
  }

  // Which payment providers each store has switched on. Only the names: a provider's settings (keys) never leave the server.
  async paymentConnectors() {
    const stores = await prisma.tenant.findMany({
      select: { id: true, name: true, slug: true, paymentProviders: { select: { provider: true }, orderBy: { provider: 'asc' } } },
      orderBy: { name: 'asc' },
    })
    return {
      data: stores
        .filter((store) => store.paymentProviders.length > 0)
        .map((store) => ({ tenantId: store.id, storeName: store.name, slug: store.slug, providers: store.paymentProviders.map((p) => p.provider) })),
    }
  }

  // One row per store with the last time the merchant did anything (any tenant event, else the last edit).
  async merchantActivity() {
    const [tenants, events] = await Promise.all([
      prisma.tenant.findMany({ select: { id: true, name: true, slug: true, status: true, city: true, country: true, createdAt: true, updatedAt: true } }),
      prisma.tenantEvent.groupBy({ by: ['tenantId'], _max: { createdAt: true } }),
    ])
    const last = new Map(events.map((e) => [e.tenantId, e._max.createdAt]))
    return tenants.map((t) => ({
      id: t.id,
      name: t.name,
      slug: t.slug,
      status: t.status,
      based_in: [t.city, t.country].filter(Boolean).join(', ') || null,
      created_at: t.createdAt.toISOString(),
      last_active_at: (last.get(t.id) ?? t.updatedAt).toISOString(),
    }))
  }

  // Slim order rows for the retention and feature pages, which only need who ordered and when.
  async orderActivity(limit: number) {
    const rows = await prisma.order.findMany({
      take: limit,
      orderBy: { createdAt: 'desc' },
      select: { tenantId: true, totalAmount: true, status: true, createdAt: true },
    })
    return rows.map((o) => ({
      merchant_id: o.tenantId,
      total_amount: Number(o.totalAmount),
      status: opsOrderStatus(o.status),
      created_at: o.createdAt.toISOString(),
    }))
  }

  // Onboarding funnel for Merchant Success: applications (applied → approved → onboarded) and the stores they became.
  async onboarding() {
    const [applications, tenants, orderCounts] = await Promise.all([
      prisma.merchantApplication.findMany({ orderBy: { createdAt: 'desc' }, take: 2000 }),
      prisma.tenant.findMany({ include: { owner: { select: { email: true } } } }),
      prisma.order.groupBy({ by: ['tenantId'], _count: { _all: true } }),
    ])
    const orders = new Map(orderCounts.map((o) => [o.tenantId, o._count._all]))
    // An application's merchantId is a human code, so link it to its store through the owner account.
    const tenantByOwner = new Map(tenants.filter((t) => t.ownerId).map((t) => [t.ownerId as string, t.id]))
    return {
      applications: applications.map((a) => ({
        id: a.id,
        status: a.status === 'pending' ? 'applied' : a.status === 'approved' ? (a.merchantId ? 'onboarded' : 'approved') : a.status,
        created_at: a.createdAt.toISOString(),
        merchant_id: (a.userId ? tenantByOwner.get(a.userId) : undefined) ?? a.merchantId,
        email: a.email,
        business_name: a.businessName,
        store_name: a.storeName,
        business_type: a.businessType,
        full_name: a.fullName,
      })),
      merchants: tenants.map((t) => ({
        id: t.id,
        name: t.name,
        owner_email: t.owner?.email ?? null,
        business_type: t.businessType,
        onboarded_at: t.createdAt.toISOString(),
        order_count: orders.get(t.id) ?? 0,
      })),
    }
  }

  async aiInvocations(limit: number) {
    const [events, apps, merchantsWithAi] = await Promise.all([
      prisma.tenantEvent.findMany({
        where: { type: 'ai_invocation' },
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: { id: true, tenantId: true, meta: true, createdAt: true },
      }),
      prisma.tenantApp.count(),
      prisma.tenantEvent.groupBy({ by: ['tenantId'], where: { type: 'ai_invocation' } }),
    ])
    const invocations = events.map((e) => {
      const meta = (e.meta ?? {}) as Record<string, unknown>
      const failed = meta.success === false || typeof meta.error === 'string'
      const latency = Number(meta.latencyMs ?? meta.latency ?? 0)
      return {
        id: e.id,
        merchant_id: e.tenantId,
        agent_name: String(meta.agent ?? meta.action ?? 'store-agent'),
        success: !failed,
        latency: Number.isFinite(latency) ? latency : 0,
        created_at: e.createdAt.toISOString(),
      }
    })
    return { invocations, agents: Array.from({ length: apps }, (_, i) => ({ id: String(i), name: 'app' })), merchantsUsingAi: merchantsWithAi.length }
  }

  async platformEvents(limit: number) {
    const rows = await prisma.tenantEvent.findMany({
      take: limit,
      orderBy: { createdAt: 'desc' },
      include: { tenant: { select: { name: true } } },
    })
    return rows.map((e) => ({
      id: e.id,
      event_type: e.type,
      merchant_id: e.tenantId,
      created_at: e.createdAt.toISOString(),
      merchants: { name: e.tenant.name },
    }))
  }

  async domains() {
    const rows = await prisma.domain.findMany({ orderBy: { createdAt: 'desc' }, take: 500 })
    const tenantIds = [...new Set(rows.map((d) => d.tenantId).filter((id): id is string => !!id))]
    const tenants = tenantIds.length
      ? await prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, slug: true } })
      : []
    const byId = new Map(tenants.map((t) => [t.id, t]))
    return rows.map((d) => ({
      id: d.id,
      hostname: d.hostname,
      status: d.status,
      connection: d.connection,
      connection_detail: d.connectionDetail,
      registrar: d.registrar,
      auto_renew: d.autoRenew,
      expires_at: d.expiresAt?.toISOString() ?? null,
      connected_at: d.connectedAt?.toISOString() ?? null,
      created_at: d.createdAt.toISOString(),
      merchant: d.tenantId ? byId.get(d.tenantId) ?? null : null,
    }))
  }

  async healthHistory() {
    if (this.history.length === 0) await this.sample()
    return [...this.history].reverse() // newest first, like the old table
  }

  private async sample() {
    try {
      const status = (await this.dashboard.systemStatus()) as Record<string, { status: string; latencyMs?: number; reason?: string }>
      const checked = new Date().toISOString()
      for (const service of ['api', 'agent', 'storefront', 'payments', 'db']) {
        const s = status[service]
        if (!s) continue
        // A quiet service (no recent AI call or payment, or no URL to check) is idle, not broken.
        const idle = s.status !== 'healthy' && /^no |not configured/.test(s.reason ?? '')
        const state = idle ? 'idle' : s.status
        this.history.push({ service, status: state, latency_ms: s.latencyMs ?? 0, error_rate: state === 'degraded' ? 100 : 0, note: idle ? NOTES[service] ?? 'No recent traffic' : s.reason ?? null, checked_at: checked })
      }
      if (this.history.length > HISTORY_LIMIT) this.history.splice(0, this.history.length - HISTORY_LIMIT)
    } catch {
      /* a failed sample just leaves a gap */
    }
  }
}
