import { createHmac, timingSafeEqual } from 'node:crypto'
import { decimalToMinor, minorToDecimal } from './money'
import type { CheckoutInput, CheckoutSession, CheckoutState, NormalizedPaymentEvent, PaymentAdapter } from './payment-adapter'

// Bachs (https://docs.bachs.io). Amounts are decimal strings in major units. Subscriptions are created by a
// checkout that contains a recurring product. Sandbox: https://sandbox-api.bachs.io with sk_sandbox_ keys.
const TOLERANCE_SECONDS = 300

export class BachsAdapter implements PaymentAdapter {
  readonly name = 'bachs'
  readonly capabilities = { recurring: true, refunds: true }

  private get key() { return process.env.BACHS_SECRET_KEY || '' }
  private get base() {
    return process.env.BACHS_API_BASE || (this.key.startsWith('sk_live_') ? 'https://api.bachs.io' : 'https://sandbox-api.bachs.io')
  }

  isConfigured() { return Boolean(this.key && process.env.BACHS_WEBHOOK_SECRET) }

  private async request<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    const response = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.key}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    })
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok) {
      // Never echo provider payloads (may contain PII); keep only the machine-readable code.
      const fields = Array.isArray(json.errors) ? (json.errors as Array<{ field?: string; message?: string }>).map((e) => `${e.field ?? ''} ${e.message ?? ''}`.trim()).join('; ') : ''
      throw new Error(`Bachs ${method} ${path} failed (${response.status}${json.error_code ? ` ${String(json.error_code)}` : ''}${fields ? `: ${fields.slice(0, 200)}` : typeof json.detail === 'string' ? `: ${json.detail.slice(0, 150)}` : ''})`)
    }
    return json as T
  }

  async createCheckout(input: CheckoutInput): Promise<CheckoutSession> {
    const body: Record<string, unknown> = {
      customer: input.customer.providerCustomerId
        ? { customer_id: input.customer.providerCustomerId }
        : { email: input.customer.email, ...(input.customer.name ? { name: input.customer.name } : {}) },
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      reference: input.reference,
      metadata: { ...(input.metadata ?? {}), description: input.description },
      expires_in_minutes: 60,
    }
    if (input.recurringProductId) body.product_cart = [{ product_id: input.recurringProductId, quantity: 1 }]
    else body.pricing = { currency: input.currency, amount: minorToDecimal(input.amountMinor, input.currency) }
    const result = await this.request<{ checkout_id?: string; checkout_url?: string; expires_at?: string }>('POST', '/v1/checkout-sessions', body, input.idempotencyKey)
    if (!result.checkout_id || !result.checkout_url) throw new Error('Bachs returned an incomplete checkout session')
    return { providerCheckoutId: result.checkout_id, checkoutUrl: result.checkout_url, expiresAt: result.expires_at ? new Date(result.expires_at) : undefined }
  }

  async getCheckoutState(providerCheckoutId: string) {
    const result = await this.request<{ status?: string; payment_status?: string; subscription?: { subscription_id?: string } | null; customer?: { customer_id?: string } | null; charge?: { payment_id?: string; subscription_id?: string } | null }>('GET', `/v1/checkout-sessions/${encodeURIComponent(providerCheckoutId)}`)
    const status = String(result.status ?? '').toLowerCase()
    const ids = {
      providerSubscriptionId: result.subscription?.subscription_id ?? result.charge?.subscription_id ?? undefined,
      providerCustomerId: result.customer?.customer_id ?? undefined,
      providerPaymentId: result.charge?.payment_id ?? undefined,
    }
    // Verified in sandbox: an unpaid session is status "open" / payment_status "requires_payment_method";
    // a finished one is status "completed" / payment_status "paid".
    let state: CheckoutState = 'unknown'
    if (status === 'completed') state = result.payment_status === 'paid' ? 'paid' : 'open'
    else if (status === 'open') state = 'open'
    else if (status === 'expired') state = 'expired'
    else if (['failed', 'canceled', 'cancelled'].includes(status)) state = 'failed'
    return { state, ...ids }
  }

  async createCustomer(input: { email: string; name?: string }) {
    const result = await this.request<{ customer_id?: string; id?: string }>('POST', '/v1/customers', { email: input.email, ...(input.name ? { name: input.name } : {}) })
    const id = result.customer_id ?? result.id
    if (!id) throw new Error('Bachs returned no customer id')
    return { providerCustomerId: id }
  }

  /** Saves a card without charging (USD card). The card number is typed on Bachs' hosted page, never on ours. */
  async createSetupCheckout(input: { providerCustomerId: string; successUrl: string; cancelUrl: string; reference: string; idempotencyKey: string }): Promise<CheckoutSession> {
    const result = await this.request<{ checkout_id?: string; checkout_url?: string; expires_at?: string }>('POST', '/v1/checkout-sessions', {
      customer: { customer_id: input.providerCustomerId }, save_payment_method: true, payment_method_types: ['USD_CARD'],
      success_url: input.successUrl, cancel_url: input.cancelUrl, reference: input.reference, expires_in_minutes: 60,
    }, input.idempotencyKey)
    if (!result.checkout_id || !result.checkout_url) throw new Error('Bachs returned an incomplete checkout session')
    return { providerCheckoutId: result.checkout_id, checkoutUrl: result.checkout_url, expiresAt: result.expires_at ? new Date(result.expires_at) : undefined }
  }

  /** Merchant-initiated charge on a saved card. The Idempotency-Key makes a retry safe (never a double charge). */
  async chargeSavedMethod(input: { providerCustomerId: string; providerMethodId: string; amountMinor: number; currency: string; description: string; reference: string; idempotencyKey: string }) {
    const result = await this.request<{ payment_id?: string; status?: string; failure_message?: string }>('POST', '/v1/charges', {
      customer: input.providerCustomerId, payment_method: input.providerMethodId,
      amount: minorToDecimal(input.amountMinor, input.currency), currency: input.currency,
      description: input.description.slice(0, 255), reference: input.reference.slice(0, 128),
    }, input.idempotencyKey)
    if (!result.payment_id) throw new Error('Bachs returned no payment id')
    const status = String(result.status ?? '').toLowerCase()
    return {
      providerPaymentId: result.payment_id,
      status: (status === 'succeeded' ? 'succeeded' : ['failed', 'expired', 'cancelled'].includes(status) ? 'failed' : 'processing') as 'succeeded' | 'processing' | 'failed',
      failureMessage: result.failure_message ? String(result.failure_message).slice(0, 200) : undefined,
    }
  }

  async createRefund(input: { providerPaymentId: string; reference: string; reason: string }) {
    const result = await this.request<{ refund_id?: string; status?: string }>('POST', '/v1/refunds', { charge_id: input.providerPaymentId, reference: input.reference, reason: input.reason.slice(0, 200) }, input.reference)
    return { providerRefundId: result.refund_id, status: result.status ?? 'processing' }
  }

  async cancelRecurringAgreement(providerSubscriptionId: string) {
    await this.request('DELETE', `/v1/subscriptions/${encodeURIComponent(providerSubscriptionId)}`)
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
    const secret = process.env.BACHS_WEBHOOK_SECRET
    if (!secret) throw new Error('Webhook secret not configured')
    const header = (name: string) => {
      const value = headers[name]
      return Array.isArray(value) ? value[0] : value
    }
    let timestamp: string | undefined
    let candidates: string[] = []
    const v2 = header('x-bachs-signature-v2')
    if (v2) {
      for (const part of v2.split(',')) {
        const [k, v] = part.trim().split('=')
        if (k === 't') timestamp = v
        if (k === 'v1' && v) candidates.push(v)
      }
    } else {
      timestamp = header('x-bachs-timestamp')
      const legacy = header('x-bachs-signature')
      if (legacy) candidates = [legacy]
    }
    if (!timestamp || !candidates.length) throw new Error('Missing webhook signature')
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) throw new Error('Stale webhook timestamp')
    const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex')
    const ok = candidates.some((candidate) => {
      const a = Buffer.from(candidate, 'utf8')
      const b = Buffer.from(expected, 'utf8')
      return a.length === b.length && timingSafeEqual(a, b)
    })
    if (!ok) throw new Error('Invalid webhook signature')
    const payload = JSON.parse(rawBody.toString('utf8')) as { id?: string }
    if (!payload.id) throw new Error('Webhook has no event id')
    return { eventId: payload.id, payload }
  }

  normalizeEvent(payload: unknown): NormalizedPaymentEvent {
    const event = payload as { id: string; type: string; data?: Record<string, unknown> }
    const data = event.data ?? {}
    const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
    const currency = str(data.currency)
    const amount = str(data.amount) ?? (typeof data.amount === 'number' ? String(data.amount) : undefined)
    let amountMinor: number | undefined
    try { if (amount && currency) amountMinor = decimalToMinor(amount, currency) } catch { amountMinor = undefined }
    // checkout.completed nests ids: data.subscription.subscription_id, data.customer.customer_id.
    // Subscription events carry the subscription itself (id / subscription_id, customer {customer_id}).
    const isSubscriptionEvent = event.type.startsWith('customer.subscription')
    const periodEndRaw = str(data.current_period_end)
    const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : undefined)
    const base = {
      provider: this.name,
      eventId: event.id,
      providerCheckoutId: str(data.checkout_id),
      providerPaymentId: str(data.charge_id) ?? str(data.payment_id) ?? str(obj(data.charge).payment_id),
      providerSubscriptionId: str(obj(data.subscription).subscription_id) ?? str(data.subscription_id) ?? (isSubscriptionEvent ? str(data.id) : undefined),
      providerCustomerId: str(obj(data.customer).customer_id) ?? str(data.customer_id),
      subscriptionStatus: isSubscriptionEvent ? str(data.status) : undefined,
      currentPeriodEnd: periodEndRaw && !Number.isNaN(Date.parse(periodEndRaw)) ? new Date(periodEndRaw) : undefined,
      providerMethodId: str(data.payment_method_id),
      card: event.type === 'payment_method.saved' ? { brand: str(data.card_brand), last4: str(data.card_last4), expMonth: num(data.card_exp_month), expYear: num(data.card_exp_year) } : undefined,
      amountMinor,
      currency,
      raw: payload,
    }
    const map: Record<string, NormalizedPaymentEvent['type']> = {
      'checkout.expired': 'checkout.expired',
      'collection.failed': 'payment.failed',
      'customer.subscription.created': 'subscription.created',
      'customer.subscription.updated': 'subscription.updated',
      'customer.subscription.deleted': 'subscription.canceled',
      'invoice.paid': 'invoice.paid',
      'invoice.payment_failed': 'invoice.payment_failed',
      'refund.paid': 'refund.completed',
    }
    // A completed checkout only counts as money received when Bachs says payment_status is "paid".
    if (event.type === 'payment_method.saved') return { ...base, type: 'payment_method.saved' }
    // An off-session charge settles by its own event. The amount is not compared: the attempt is bound by charge id,
    // which only our authenticated API call could have created, and the figure may include a passed-on fee.
    if (event.type === 'collection.succeeded') return { ...base, amountMinor: undefined, type: base.providerCheckoutId ? 'ignored' : 'payment.succeeded' }
    if (event.type === 'checkout.completed') return { ...base, type: data.payment_status === 'paid' ? 'checkout.paid' : 'ignored' }
    return { ...base, type: map[event.type] ?? 'ignored' }
  }
}
