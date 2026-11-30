import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { billingAudit, logBilling } from './audit'
import { EntitlementService } from './entitlement.service'
import { minorToDecimal } from './money'
import { BachsAdapter } from './bachs.adapter'
import { PaymentAdapterRegistry, type NormalizedPaymentEvent } from './payment-adapter'
import { type BillingPeriod, getPlan, getPlans, periodEnd, priceFor } from './plans'

export type FulfillmentHandler = (attempt: { id: string; userId: string; referenceId: string | null; paidAt: Date }) => Promise<void>
export type PaymentFailureHandler = (attempt: { id: string; userId: string; referenceId: string | null }, reason: string) => Promise<void>

function frontendUrl() {
  return (process.env.SELTRA_FRONTEND_URL || 'https://commerce.seltra.co').replace(/\/+$/, '')
}

@Injectable()
export class BillingService {
  readonly registry = new PaymentAdapterRegistry().register(new BachsAdapter())
  private readonly fulfillers = new Map<string, FulfillmentHandler>()
  private readonly failureHandlers = new Map<string, PaymentFailureHandler>()

  constructor(private readonly entitlements: EntitlementService) {}

  registerPurpose(purpose: string, onPaid: FulfillmentHandler, onFailed: PaymentFailureHandler) {
    this.fulfillers.set(purpose, onPaid)
    this.failureHandlers.set(purpose, onFailed)
  }

  providerReady() {
    try { return this.registry.active().isConfigured() } catch { return false }
  }

  // ── Summary ──────────────────────────────────────────────────────────────────────────────────────

  async summary(userId: string) {
    const [entitlement, subscription, attempts, pending] = await Promise.all([
      this.entitlements.resolve(userId),
      prisma.subscription.findUnique({ where: { userId } }),
      prisma.paymentAttempt.findMany({ where: { userId, status: 'succeeded' }, orderBy: { paidAt: 'desc' }, take: 20 }),
      prisma.paymentAttempt.findFirst({ where: { userId, purpose: 'subscription', status: 'open', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } }),
    ])
    return {
      plan: entitlement.plan,
      source: entitlement.source,
      billingExempt: entitlement.billingExempt,
      status: entitlement.billingExempt ? 'exempt' : subscription?.status ?? 'free',
      period: subscription?.period ?? null,
      recurring: subscription?.recurring ?? false,
      currentPeriodEnd: entitlement.billingExempt ? null : subscription?.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: subscription?.status === 'cancel_at_period_end',
      pendingCheckout: pending ? { id: pending.id, checkoutUrl: pending.checkoutUrl } : null,
      checkoutAvailable: this.providerReady(),
      plans: getPlans().map((plan) => ({
        id: plan.id,
        name: plan.name,
        prices: plan.prices.map((p) => ({ period: p.period, amount: minorToDecimal(p.amountMinor, p.currency), currency: p.currency })),
      })),
      payments: attempts.map((a) => ({ id: a.id, purpose: a.purpose, amount: minorToDecimal(a.amountMinor, a.currency), currency: a.currency, paidAt: a.paidAt })),
    }
  }

  // ── Checkout ─────────────────────────────────────────────────────────────────────────────────────

  async startProCheckout(userId: string, periodInput: string) {
    const period: BillingPeriod = periodInput === 'yearly' ? 'yearly' : 'monthly'
    const plan = getPlan('pro')!
    const price = priceFor(plan, period)!
    const entitlement = await this.entitlements.resolve(userId)
    if (entitlement.billingExempt) throw new ConflictException('Your account already includes Pro. No payment is needed.')
    const sub = await prisma.subscription.findUnique({ where: { userId } })
    if (sub && this.entitlements.subscriptionEntitles(sub) && sub.status !== 'cancel_at_period_end') {
      throw new ConflictException('You are already on Pro.')
    }
    const monthlyProduct = process.env.BACHS_PRO_MONTHLY_PRODUCT_ID
    const yearlyProduct = process.env.BACHS_PRO_YEARLY_PRODUCT_ID
    const recurringProductId = (period === 'yearly' ? yearlyProduct : monthlyProduct) || undefined
    return this.createPayment({
      userId,
      purpose: 'subscription',
      referenceId: `pro:${period}`,
      amountMinor: price.amountMinor,
      currency: price.currency,
      description: `Seltra Pro (${period})`,
      openKey: `open:subscription:${userId}`,
      returnQuery: 'billing=return',
      recurringProductId,
    })
  }

  /** Race-safe: the unique open key means two simultaneous requests share one checkout session. */
  async createPayment(input: {
    userId: string
    purpose: string
    referenceId: string
    amountMinor: number
    currency: string
    description: string
    openKey: string
    returnQuery: string
    recurringProductId?: string
  }) {
    if (!this.providerReady()) throw new ServiceUnavailableException('Payments are not available yet. Please try again later.')
    const adapter = this.registry.active()
    const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { email: true, name: true } })
    if (!user) throw new BadRequestException('Account not found')

    const existing = await prisma.paymentAttempt.findUnique({ where: { idempotencyKey: input.openKey } })
    if (existing) {
      if (existing.status === 'open' && existing.checkoutUrl && (!existing.expiresAt || existing.expiresAt > new Date()) && existing.referenceId === input.referenceId && existing.amountMinor === input.amountMinor) {
        return { attemptId: existing.id, checkoutUrl: existing.checkoutUrl, reused: true }
      }
      if (existing.status === 'open' && !existing.checkoutUrl && Date.now() - existing.createdAt.getTime() < 30_000) {
        throw new ConflictException('Checkout is being prepared. Try again in a moment.')
      }
      await this.finalizeAttempt(existing.id, existing.status === 'open' ? 'expired' : existing.status)
    }

    let attempt
    try {
      attempt = await prisma.paymentAttempt.create({
        data: {
          userId: input.userId, purpose: input.purpose, referenceId: input.referenceId, provider: adapter.name,
          amountMinor: input.amountMinor, currency: input.currency, idempotencyKey: input.openKey,
        },
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Checkout is being prepared. Try again in a moment.')
      }
      throw error
    }

    try {
      const session = await adapter.createCheckout({
        amountMinor: input.amountMinor,
        currency: input.currency,
        description: input.description,
        reference: attempt.id,
        idempotencyKey: attempt.id,
        customer: { email: user.email, name: user.name ?? undefined },
        successUrl: `${frontendUrl()}/dashboard?${input.returnQuery}&attempt=${attempt.id}`,
        cancelUrl: `${frontendUrl()}/dashboard?${input.returnQuery}&attempt=${attempt.id}&canceled=1`,
        recurringProductId: input.recurringProductId,
        metadata: { seltra_attempt_id: attempt.id, purpose: input.purpose },
      })
      await prisma.paymentAttempt.update({
        where: { id: attempt.id },
        data: { providerCheckoutId: session.providerCheckoutId, checkoutUrl: session.checkoutUrl, expiresAt: session.expiresAt ?? new Date(Date.now() + 60 * 60_000), metadata: { recurring: Boolean(input.recurringProductId) } },
      })
      logBilling('checkout_created', { attemptId: attempt.id, purpose: input.purpose, provider: adapter.name })
      return { attemptId: attempt.id, checkoutUrl: session.checkoutUrl, reused: false }
    } catch (error) {
      await this.finalizeAttempt(attempt.id, 'failed')
      logBilling('checkout_create_failed', { attemptId: attempt.id, message: error instanceof Error ? error.message : String(error) })
      throw new ServiceUnavailableException('We could not start checkout. You have not been charged. Please try again.')
    }
  }

  /** Closing an attempt frees its open key so the user can start a fresh checkout. */
  private async finalizeAttempt(id: string, status: string, extra: Prisma.PaymentAttemptUpdateInput = {}) {
    const attempt = await prisma.paymentAttempt.findUnique({ where: { id } })
    if (!attempt) return
    const key = attempt.idempotencyKey.startsWith('open:') ? `${attempt.idempotencyKey}:closed:${id}` : attempt.idempotencyKey
    await prisma.paymentAttempt.update({ where: { id }, data: { status, idempotencyKey: key, ...extra } })
  }

  /** Called when the browser returns from checkout. Never grants on the redirect alone: asks the provider. */
  async attemptStatus(userId: string, attemptId: string) {
    const attempt = await prisma.paymentAttempt.findFirst({ where: { id: attemptId, userId } })
    if (!attempt) throw new BadRequestException('Unknown payment')
    if (attempt.status === 'open' && attempt.providerCheckoutId) {
      try {
        const { state, ...ids } = await this.registry.get(attempt.provider).getCheckoutState(attempt.providerCheckoutId)
        if (state === 'paid') await this.markPaid(attempt.id, ids)
        else if (state === 'expired') await this.markFailed(attempt.id, 'expired', 'Checkout expired')
        else if (state === 'failed') await this.markFailed(attempt.id, 'failed', 'Payment failed')
      } catch (error) {
        logBilling('checkout_verify_failed', { attemptId, message: error instanceof Error ? error.message : String(error) })
      }
    }
    const fresh = await prisma.paymentAttempt.findUnique({ where: { id: attemptId } })
    return { id: attemptId, purpose: fresh?.purpose, status: fresh?.status === 'succeeded' ? 'paid' : fresh?.status === 'open' ? 'pending' : fresh?.status }
  }

  // ── Cancellation ─────────────────────────────────────────────────────────────────────────────────

  async cancelSubscription(userId: string, requestId?: string) {
    const sub = await prisma.subscription.findUnique({ where: { userId } })
    if (!sub || !this.entitlements.subscriptionEntitles(sub) || sub.status === 'cancel_at_period_end') {
      throw new BadRequestException('There is no active subscription to cancel.')
    }
    if (sub.recurring && sub.providerSubscriptionId) {
      const adapter = this.registry.get(sub.provider)
      if (!adapter.cancelRecurringAgreement) throw new ServiceUnavailableException('Cancellation is not available right now.')
      await adapter.cancelRecurringAgreement(sub.providerSubscriptionId)
    }
    const updated = await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'cancel_at_period_end', canceledAt: new Date() } })
    await billingAudit({ actorId: userId, targetId: userId, action: 'subscription_cancel_at_period_end', before: { status: sub.status }, after: { status: updated.status }, requestId })
    return { status: updated.status, currentPeriodEnd: updated.currentPeriodEnd }
  }

  // ── Webhooks ─────────────────────────────────────────────────────────────────────────────────────

  async handleWebhook(provider: string, rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
    const adapter = this.registry.get(provider)
    const verified = adapter.verifyWebhook(rawBody, headers) // throws on invalid signature
    const type = String((verified.payload as { type?: string }).type ?? 'unknown')
    try {
      await prisma.providerEvent.create({ data: { provider, eventId: verified.eventId, type, payload: verified.payload as Prisma.InputJsonValue } })
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error
      const prior = await prisma.providerEvent.findUnique({ where: { provider_eventId: { provider, eventId: verified.eventId } } })
      if (prior && prior.status !== 'failed') return { duplicate: true }
    }
    try {
      await this.applyEvent(adapter.normalizeEvent(verified.payload))
      await prisma.providerEvent.update({ where: { provider_eventId: { provider, eventId: verified.eventId } }, data: { status: 'processed', processedAt: new Date(), error: null } })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await prisma.providerEvent.update({ where: { provider_eventId: { provider, eventId: verified.eventId } }, data: { status: 'failed', error: message.slice(0, 500) } })
      logBilling('webhook_processing_failed', { provider, eventId: verified.eventId, message })
      throw error // non-2xx so the provider retries; processing is replay-safe
    }
    return { ok: true }
  }

  async applyEvent(event: NormalizedPaymentEvent) {
    switch (event.type) {
      case 'checkout.paid': {
        const attempt = event.providerCheckoutId ? await prisma.paymentAttempt.findFirst({ where: { provider: event.provider, providerCheckoutId: event.providerCheckoutId } }) : null
        if (!attempt) return
        await this.markPaid(attempt.id, event)
        return
      }
      case 'checkout.expired':
      case 'payment.failed': {
        const attempt = event.providerCheckoutId ? await prisma.paymentAttempt.findFirst({ where: { provider: event.provider, providerCheckoutId: event.providerCheckoutId } }) : null
        if (attempt) await this.markFailed(attempt.id, event.type === 'checkout.expired' ? 'expired' : 'failed', event.type)
        return
      }
      case 'subscription.created':
      case 'subscription.updated': {
        const sub = await this.findSubscription(event)
        if (!sub) return
        const data: Prisma.SubscriptionUpdateInput = {}
        if (event.providerSubscriptionId && !sub.providerSubscriptionId) data.providerSubscriptionId = event.providerSubscriptionId
        if (event.providerCustomerId && !sub.providerCustomerId) data.providerCustomerId = event.providerCustomerId
        // Bachs statuses: trialing | active | past_due | unpaid | canceled. Never resurrect an ended subscription.
        if (!['expired', 'canceled'].includes(sub.status)) {
          if (event.currentPeriodEnd && (!sub.currentPeriodEnd || event.currentPeriodEnd > sub.currentPeriodEnd)) data.currentPeriodEnd = event.currentPeriodEnd
          if (event.subscriptionStatus === 'past_due' && sub.status === 'active') data.status = 'past_due'
          if (event.subscriptionStatus === 'active' && sub.status === 'past_due') data.status = 'active'
        }
        if (Object.keys(data).length) {
          await prisma.subscription.update({ where: { id: sub.id }, data })
          await this.entitlements.syncPlan(sub.userId)
        }
        return
      }
      case 'subscription.canceled': {
        const sub = await this.findSubscription(event)
        if (!sub || ['expired', 'canceled'].includes(sub.status)) return
        const stillPaid = sub.currentPeriodEnd && sub.currentPeriodEnd > new Date()
        await prisma.subscription.update({ where: { id: sub.id }, data: { status: stillPaid ? 'cancel_at_period_end' : 'canceled', canceledAt: sub.canceledAt ?? new Date() } })
        await this.entitlements.syncPlan(sub.userId)
        return
      }
      case 'invoice.paid': {
        const sub = await this.findSubscription(event)
        if (!sub || !['active', 'past_due'].includes(sub.status)) return
        const now = new Date()
        // The first invoice is covered by the checkout. Only extend when a renewal is actually due.
        if (sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() - now.getTime() > 3 * 24 * 60 * 60 * 1000) return
        const start = sub.currentPeriodEnd && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now
        await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'active', currentPeriodStart: start, currentPeriodEnd: periodEnd(start, sub.period as BillingPeriod) } })
        await billingAudit({ targetId: sub.userId, action: 'subscription_renewed' })
        await this.entitlements.syncPlan(sub.userId)
        return
      }
      case 'invoice.payment_failed': {
        const sub = await this.findSubscription(event)
        if (sub?.status === 'active') {
          await prisma.subscription.update({ where: { id: sub.id }, data: { status: 'past_due' } })
          await billingAudit({ targetId: sub.userId, action: 'subscription_past_due' })
        }
        return
      }
      default:
        return
    }
  }

  private async findSubscription(event: NormalizedPaymentEvent) {
    if (event.providerSubscriptionId) {
      const bySub = await prisma.subscription.findFirst({ where: { providerSubscriptionId: event.providerSubscriptionId } })
      if (bySub) return bySub
    }
    if (event.providerCustomerId) return prisma.subscription.findFirst({ where: { provider: event.provider, providerCustomerId: event.providerCustomerId } })
    return null
  }

  /** Idempotent: a replayed paid event finds the attempt already succeeded and does nothing. */
  private async markPaid(attemptId: string, event: Partial<NormalizedPaymentEvent>) {
    const attempt = await prisma.paymentAttempt.findUnique({ where: { id: attemptId } })
    if (!attempt || attempt.status === 'succeeded') return
    if (event.amountMinor !== undefined && event.currency && (event.amountMinor !== attempt.amountMinor || event.currency !== attempt.currency)) {
      await this.finalizeAttempt(attemptId, 'mismatch')
      await billingAudit({ targetId: attempt.userId, action: 'payment_amount_mismatch', before: { amountMinor: attempt.amountMinor, currency: attempt.currency }, after: { amountMinor: event.amountMinor, currency: event.currency } })
      logBilling('payment_amount_mismatch', { attemptId })
      return
    }
    // Compare-and-set so two concurrent deliveries fulfil once.
    const claimed = await prisma.paymentAttempt.updateMany({
      where: { id: attemptId, status: { in: ['open', 'expired', 'failed'] } },
      data: { status: 'succeeded', paidAt: new Date(), providerPaymentId: event.providerPaymentId ?? attempt.providerPaymentId },
    })
    if (claimed.count === 0) return
    const paidAt = new Date()
    await this.finalizeAttempt(attemptId, 'succeeded')
    if (attempt.purpose === 'subscription') await this.fulfillSubscription(attempt, event, paidAt)
    else {
      const handler = this.fulfillers.get(attempt.purpose)
      if (handler) await handler({ id: attempt.id, userId: attempt.userId, referenceId: attempt.referenceId, paidAt })
    }
    logBilling('payment_succeeded', { attemptId, purpose: attempt.purpose })
  }

  private async markFailed(attemptId: string, status: 'expired' | 'failed', reason: string) {
    const attempt = await prisma.paymentAttempt.findUnique({ where: { id: attemptId } })
    if (!attempt || attempt.status === 'succeeded' || attempt.status !== 'open') return
    await this.finalizeAttempt(attemptId, status)
    const handler = this.failureHandlers.get(attempt.purpose)
    if (handler) await handler({ id: attempt.id, userId: attempt.userId, referenceId: attempt.referenceId }, reason)
  }

  private async fulfillSubscription(attempt: { userId: string; referenceId: string | null; provider: string; metadata: unknown }, event: Partial<NormalizedPaymentEvent>, paidAt: Date) {
    const period: BillingPeriod = attempt.referenceId?.endsWith(':yearly') ? 'yearly' : 'monthly'
    const recurring = Boolean((attempt.metadata as { recurring?: boolean } | null)?.recurring)
    const existing = await prisma.subscription.findUnique({ where: { userId: attempt.userId } })
    const start = existing?.currentPeriodEnd && existing.currentPeriodEnd > paidAt && existing.status !== 'canceled' ? existing.currentPeriodEnd : paidAt
    const data = {
      planId: 'pro', period, status: 'active', provider: attempt.provider, recurring,
      providerCustomerId: event.providerCustomerId ?? existing?.providerCustomerId ?? null,
      providerSubscriptionId: event.providerSubscriptionId ?? (recurring ? existing?.providerSubscriptionId ?? null : null),
      currentPeriodStart: start, currentPeriodEnd: periodEnd(start, period), canceledAt: null,
    }
    await prisma.subscription.upsert({ where: { userId: attempt.userId }, create: { userId: attempt.userId, ...data }, update: data })
    await billingAudit({ targetId: attempt.userId, action: 'subscription_activated', before: { status: existing?.status ?? 'free' }, after: { status: 'active', period } })
    await this.entitlements.syncPlan(attempt.userId)
  }

  /** Refunds a settled payment through its original provider. Never throws: returns whether it was initiated. */
  async refundAttempt(attemptId: string, reason: string): Promise<boolean> {
    const attempt = await prisma.paymentAttempt.findUnique({ where: { id: attemptId } })
    if (!attempt || attempt.status !== 'succeeded' || !attempt.providerPaymentId) return false
    const adapter = this.registry.get(attempt.provider)
    if (!adapter.createRefund) return false
    try {
      const refund = await adapter.createRefund({ providerPaymentId: attempt.providerPaymentId, reference: `refund-${attempt.id}`, reason })
      await prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { metadata: { ...((attempt.metadata as object | null) ?? {}), refund } as Prisma.InputJsonValue } })
      await billingAudit({ targetId: attempt.userId, action: 'payment_refund_initiated', after: { attemptId, refund }, reason })
      logBilling('refund_initiated', { attemptId })
      return true
    } catch (error) {
      logBilling('refund_failed', { attemptId, message: error instanceof Error ? error.message : String(error) })
      return false
    }
  }

  newCorrelationId() { return randomUUID() }
}
