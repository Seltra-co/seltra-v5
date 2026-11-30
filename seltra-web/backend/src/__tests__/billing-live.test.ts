import 'dotenv/config'
import { createHmac, randomUUID } from 'node:crypto'
import { prisma } from '../db'
import { BillingService } from '../billing/billing.service'
import { EntitlementService } from '../billing/entitlement.service'
import { DomainService } from '../billing/domain.service'
import type { ResendService } from '../resend/resend.service'

// Live integration test: real dev database + Bachs SANDBOX (creates a real sandbox checkout session).
// Run with RUN_BILLING_LIVE=1. It creates and removes its own rows.
const live = process.env.RUN_BILLING_LIVE === '1' && (process.env.BACHS_SECRET_KEY ?? '').startsWith('sk_sandbox_')
const d = live ? describe : describe.skip
jest.setTimeout(90_000)

function signed(body: object) {
  const raw = Buffer.from(JSON.stringify(body))
  const ts = Math.floor(Date.now() / 1000)
  const sig = createHmac('sha256', process.env.BACHS_WEBHOOK_SECRET as string).update(`${ts}.`).update(raw).digest('hex')
  return { raw, headers: { 'x-bachs-signature-v2': `t=${ts},v1=${sig}` } as Record<string, string> }
}

d('billing against the Bachs sandbox', () => {
  const entitlements = new EntitlementService()
  const billing = new BillingService(entitlements)
  const userIds: string[] = []
  const mkUser = async (email = `billing-live-${randomUUID()}@example.com`) => {
    const u = await prisma.user.create({ data: { email, passwordHash: 'x', name: 'Live Test' } })
    userIds.push(u.id)
    return u
  }
  afterAll(async () => {
    for (const id of userIds) {
      await prisma.savedPaymentMethod.deleteMany({ where: { userId: id } })
      await prisma.paymentAttempt.deleteMany({ where: { userId: id } })
      await prisma.subscription.deleteMany({ where: { userId: id } })
      await prisma.billingPolicy.deleteMany({ where: { userId: id } })
      await prisma.billingAuditLog.deleteMany({ where: { targetId: id } })
      await prisma.user.delete({ where: { id } }).catch(() => undefined)
    }
    await prisma.providerEvent.deleteMany({ where: { eventId: { startsWith: 'evt_live_' } } })
    await prisma.$disconnect()
  })

  it('creates one recurring checkout, grants Pro only after a verified webhook, and ignores replays', async () => {
    const user = await mkUser()
    const first = await billing.startProCheckout(user.id, 'monthly')
    expect(first.checkoutUrl).toMatch(/^https:\/\/sandbox-checkout\.bachs\.io\//)
    const again = await billing.startProCheckout(user.id, 'monthly')
    expect(again.attemptId).toBe(first.attemptId) // duplicate checkout prevention

    // Browser return alone grants nothing.
    expect((await billing.attemptStatus(user.id, first.attemptId)).status).toBe('pending')
    expect((await entitlements.resolve(user.id)).plan).toBe('free')

    const attempt = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: first.attemptId } })
    const event = { id: `evt_live_${randomUUID()}`, type: 'checkout.completed', data: { checkout_id: attempt.providerCheckoutId, status: 'completed', payment_status: 'paid', amount: '15.00', currency: 'USD', subscription: { subscription_id: 'sub_live_test' }, customer: { customer_id: 'cust_live_test' }, charge: { payment_id: 'ch_live_test' } } }

    // Bad signature is rejected and grants nothing.
    const bad = signed(event)
    await expect(billing.handleWebhook('bachs', bad.raw, { 'x-bachs-signature-v2': `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}` })).rejects.toThrow(/signature/i)
    expect((await entitlements.resolve(user.id)).plan).toBe('free')

    const ok = signed(event)
    expect(await billing.handleWebhook('bachs', ok.raw, ok.headers)).toEqual({ ok: true })
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { userId: user.id } })
    expect(sub).toMatchObject({ status: 'active', planId: 'pro', providerSubscriptionId: 'sub_live_test', providerCustomerId: 'cust_live_test', recurring: true })
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).plan).toBe('premium')

    const replay = signed(event)
    expect(await billing.handleWebhook('bachs', replay.raw, replay.headers)).toEqual({ duplicate: true })
    expect(await prisma.subscription.count({ where: { userId: user.id } })).toBe(1)
  })

  it('refuses to fulfil a payment whose amount does not match', async () => {
    const user = await mkUser()
    const { attemptId } = await billing.startProCheckout(user.id, 'monthly')
    const attempt = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } })
    const event = { id: `evt_live_${randomUUID()}`, type: 'checkout.completed', data: { checkout_id: attempt.providerCheckoutId, status: 'completed', payment_status: 'paid', amount: '1.00', currency: 'USD' } }
    const s = signed(event)
    await billing.handleWebhook('bachs', s.raw, s.headers)
    expect((await entitlements.resolve(user.id)).plan).toBe('free')
    expect((await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } })).status).toBe('mismatch')
  })

  it('cancels at period end and keeps Pro until then', async () => {
    const user = await mkUser()
    const { attemptId } = await billing.startProCheckout(user.id, 'monthly')
    const attempt = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } })
    const s = signed({ id: `evt_live_${randomUUID()}`, type: 'checkout.completed', data: { checkout_id: attempt.providerCheckoutId, status: 'completed', payment_status: 'paid', amount: '15.00', currency: 'USD' } })
    await billing.handleWebhook('bachs', s.raw, s.headers)
    // Not recurring-linked at provider (no subscription id in this event), so cancel is local only.
    const result = await billing.cancelSubscription(user.id)
    expect(result.status).toBe('cancel_at_period_end')
    expect((await entitlements.resolve(user.id)).plan).toBe('pro')
  })

  it('founder exemption: Pro with no billing, bound to the account id, and no checkout offered', async () => {
    const email = `exempt-${randomUUID()}@example.com`
    const user = await mkUser(email)
    process.env.BILLING_EXEMPT_SEED_EMAILS = email
    await entitlements.bootstrapExemptions()
    expect(await entitlements.resolve(user.id)).toMatchObject({ plan: 'pro', source: 'billing_exempt', billingExempt: true })
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).plan).toBe('premium')
    await expect(billing.startProCheckout(user.id, 'monthly')).rejects.toThrow(/already includes Pro/)
    expect(await prisma.paymentAttempt.count({ where: { userId: user.id } })).toBe(0)
    // Email change: the policy follows the account id.
    await prisma.user.update({ where: { id: user.id }, data: { email: `renamed-${randomUUID()}@example.com` } })
    expect((await entitlements.resolve(user.id)).billingExempt).toBe(true)
  })

  it('saved card: hosted setup checkout, signed payment_method.saved webhook stores only an encrypted token, and a charge on an unknown card fails safely', async () => {
    process.env.DOMAIN_SECRET_KEY = process.env.DOMAIN_SECRET_KEY || 'test-secret-key'
    const user = await mkUser(`seltra-live-${randomUUID()}@mailinator.com`) // the customers API checks the mail domain accepts mail
    const { checkoutUrl } = await billing.startCardSetup(user.id)
    expect(checkoutUrl).toMatch(/sandbox-checkout\.bachs\.io/)
    const attempt = await prisma.paymentAttempt.findFirstOrThrow({ where: { userId: user.id, purpose: 'card_setup' } })
    const customerId = (attempt.metadata as { customerId: string }).customerId
    expect(customerId).toMatch(/^cust_/)

    // A webhook for a customer we never asked to save a card for attaches nothing.
    const stranger = signed({ id: `evt_live_${randomUUID()}`, type: 'payment_method.saved', data: { payment_method_id: 'pm_stranger', customer: { customer_id: 'cust_unknown' }, card_brand: 'visa', card_last4: '4242' } })
    await billing.handleWebhook('bachs', stranger.raw, stranger.headers)
    expect(await prisma.savedPaymentMethod.count({ where: { userId: user.id } })).toBe(0)

    const ev = signed({ id: `evt_live_${randomUUID()}`, type: 'payment_method.saved', data: { payment_method_id: 'pm_live_fake_0001', customer: { customer_id: customerId }, type: 'card', card_brand: 'visa', card_last4: '4242', card_exp_month: 12, card_exp_year: 2040 } })
    await billing.handleWebhook('bachs', ev.raw, ev.headers)
    const methods = await billing.listPaymentMethods(user.id)
    expect(methods.methods).toEqual([expect.objectContaining({ brand: 'visa', last4: '4242', isDefault: true })])
    const row = await prisma.savedPaymentMethod.findFirstOrThrow({ where: { userId: user.id } })
    expect(row.methodEnc).not.toContain('pm_live_fake_0001') // encrypted at rest
    expect(JSON.stringify(methods)).not.toContain('pm_live_fake_0001') // never sent to the browser

    const charge = await billing.chargeSavedCard({ userId: user.id, purpose: 'domain_order', referenceId: randomUUID(), amountMinor: 1212, currency: 'USD', description: 'test', idempotencyKey: `live-charge-${randomUUID()}` })
    expect(charge.ok).toBe(false) // pm_live_fake_0001 does not exist at the provider

    await billing.removePaymentMethod(user.id, row.id)
    expect((await billing.listPaymentMethods(user.id)).methods).toHaveLength(0)
    expect((await billing.chargeSavedCard({ userId: user.id, purpose: 'domain_order', referenceId: randomUUID(), amountMinor: 1212, currency: 'USD', description: 'x', idempotencyKey: `live-charge-${randomUUID()}` })).reason).toBe('No saved card.')
  })

  it('domains: real Cloudflare quote, 1% fee, Pro gate, sandbox payment, then a simulated registration exactly once', async () => {
    process.env.DOMAIN_REGISTRAR = 'cloudflare'
    const domains = new DomainService(billing, entitlements, {} as ResendService)
    const free = await mkUser()
    const contact = { firstName: 'Ama', lastName: 'Mensah', email: 'ama@example.com', phone: '+233241234567', address1: '1 Test St', city: 'Accra', state: 'Greater Accra', country: 'GH', postalCode: '00233' }
    const label = `seltra-live-${randomUUID().slice(0, 12)}`
    await expect(domains.createOrder(free.id, { domain: `${label}.com`, contact })).rejects.toThrow(/Pro plan/)

    const pro = await mkUser()
    await prisma.billingPolicy.create({ data: { userId: pro.id, grantPlan: 'pro', grantReason: 'live test' } })
    await entitlements.syncPlan(pro.id)
    const { results } = await domains.search(pro.id, `${label}.com`)
    const hit = results.find((r) => r.domain === `${label}.com`)
    expect(hit?.status).toBe('available')
    const base = Math.round(Number(hit?.basePrice) * 100)
    expect(Math.round(Number(hit?.seltraFee) * 100)).toBe(Math.floor((base * 100 + 5000) / 10000))

    const order = await domains.createOrder(pro.id, { domain: `${label}.com`, contact })
    expect(order.checkoutUrl).toMatch(/sandbox-checkout\.bachs\.io/)
    const row = await prisma.domainOrder.findUniqueOrThrow({ where: { id: order.orderId } })
    expect(row.totalMinor).toBe(row.baseMinor + row.commissionMinor)
    const attempt = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: row.paymentAttemptId as string } })
    expect(attempt.amountMinor).toBe(row.totalMinor)

    const event = { id: `evt_live_${randomUUID()}`, type: 'checkout.completed', data: { checkout_id: attempt.providerCheckoutId, status: 'completed', payment_status: 'paid', amount: (row.totalMinor / 100).toFixed(2), currency: 'USD', charge: { payment_id: 'ch_live_domain' } } }
    for (let i = 0; i < 2; i++) { // second delivery has a new event id: still exactly one registration
      const s = signed(i === 0 ? event : { ...event, id: `evt_live_${randomUUID()}` })
      await billing.handleWebhook('bachs', s.raw, s.headers)
    }
    const done = await prisma.domainOrder.findUniqueOrThrow({ where: { id: order.orderId } })
    expect(done.status).toBe('registered')
    expect(done.registrarRef).toBe(`simulated_${label}.com`)
    expect(await prisma.domain.count({ where: { hostname: `${label}.com` } })).toBe(1)
    await prisma.domain.deleteMany({ where: { userId: pro.id } })
    await prisma.domainOrder.deleteMany({ where: { userId: pro.id } })
  })
})
