// Provider-agnostic contract for Seltra-owned payments (Pro, domains). Business services depend on this,
// never on a provider SDK. Merchant-customer payment processing (Paystack/Moolre/...) is a separate domain.
export interface CheckoutInput {
  amountMinor: number
  currency: string
  description: string
  reference: string
  idempotencyKey: string
  customer: { email: string; name?: string; providerCustomerId?: string }
  successUrl: string
  cancelUrl: string
  /** Recurring products are created at the provider; when set the checkout becomes a subscription. */
  recurringProductId?: string
  metadata?: Record<string, string>
}

export interface CheckoutSession { providerCheckoutId: string; checkoutUrl: string; expiresAt?: Date }

export type CheckoutState = 'open' | 'paid' | 'expired' | 'failed' | 'unknown'

export interface NormalizedPaymentEvent {
  provider: string
  eventId: string
  type:
    | 'checkout.paid' | 'checkout.expired' | 'payment.failed'
    | 'subscription.created' | 'subscription.updated' | 'subscription.canceled'
    | 'invoice.paid' | 'invoice.payment_failed'
    | 'refund.completed' | 'payment.succeeded' | 'payment_method.saved' | 'ignored'
  providerCheckoutId?: string
  providerPaymentId?: string
  providerSubscriptionId?: string
  providerCustomerId?: string
  /** Authoritative subscription state when the provider sends it (Bachs: status, current_period_end). */
  subscriptionStatus?: string
  currentPeriodEnd?: Date
  providerMethodId?: string
  card?: { brand?: string; last4?: string; expMonth?: number; expYear?: number }
  amountMinor?: number
  currency?: string
  raw: unknown
}

export interface PaymentAdapter {
  readonly name: string
  readonly capabilities: { recurring: boolean; refunds: boolean }
  isConfigured(): boolean
  createCheckout(input: CheckoutInput): Promise<CheckoutSession>
  getCheckoutState(providerCheckoutId: string): Promise<{ state: CheckoutState; providerSubscriptionId?: string; providerCustomerId?: string; providerPaymentId?: string }>
  cancelRecurringAgreement?(providerSubscriptionId: string): Promise<void>
  /** Full refund of a settled payment. Asynchronous at the provider. */
  createRefund?(input: { providerPaymentId: string; reference: string; reason: string }): Promise<{ providerRefundId?: string; status: string }>
  /** Saved-card support (off-session charges). The card itself is only ever entered on the provider's hosted page. */
  createCustomer?(input: { email: string; name?: string }): Promise<{ providerCustomerId: string }>
  createSetupCheckout?(input: { providerCustomerId: string; successUrl: string; cancelUrl: string; reference: string; idempotencyKey: string }): Promise<CheckoutSession>
  chargeSavedMethod?(input: { providerCustomerId: string; providerMethodId: string; amountMinor: number; currency: string; description: string; reference: string; idempotencyKey: string }): Promise<{ providerPaymentId: string; status: 'succeeded' | 'processing' | 'failed'; failureMessage?: string }>
  /** Throws if the signature is invalid or stale. Must use the raw request body. */
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): { eventId: string; payload: unknown }
  normalizeEvent(payload: unknown): NormalizedPaymentEvent
}

export class PaymentAdapterRegistry {
  private readonly adapters = new Map<string, PaymentAdapter>()
  register(adapter: PaymentAdapter) { this.adapters.set(adapter.name, adapter); return this }
  get(name: string) {
    const adapter = this.adapters.get(name)
    if (!adapter) throw new Error(`Unknown payment provider: ${name}`)
    return adapter
  }
  /** Provider used for NEW transactions. Existing agreements stay with their original provider. */
  active() { return this.get(process.env.SELTRA_BILLING_PROVIDER || 'bachs') }
}
