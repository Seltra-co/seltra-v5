import { createHmac } from 'node:crypto'
import { BachsAdapter } from '../billing/bachs.adapter'
import { normalizeFqdn } from '../billing/domain-registrar'
import { commissionMinor, decimalToMinor, minorToDecimal, priceDomain } from '../billing/money'
import { periodEnd } from '../billing/plans'

describe('money', () => {
  it('parses and formats without floats', () => {
    expect(decimalToMinor('12.00', 'USD')).toBe(1200)
    expect(decimalToMinor('0.1', 'USD')).toBe(10)
    expect(minorToDecimal(1212, 'USD')).toBe('12.12')
    expect(minorToDecimal(5, 'USD')).toBe('0.05')
    expect(() => decimalToMinor('1.005', 'USD')).toThrow()
  })
  it('applies the 1% commission with half-up rounding (brief example: $12.00 -> $0.12)', () => {
    expect(priceDomain(1200)).toEqual({ baseMinor: 1200, commissionMinor: 12, taxesAndFeesMinor: 0, totalMinor: 1212 })
    expect(commissionMinor(1250)).toBe(13) // 12.5 cents rounds up
    expect(commissionMinor(1249)).toBe(12)
    expect(priceDomain(1299).totalMinor).toBe(1299 + 13)
  })
})

describe('domain names', () => {
  it('normalizes and rejects', () => {
    expect(normalizeFqdn('HTTPS://www.Example.com/path')).toBe('example.com')
    expect(normalizeFqdn('bad_name.com')).toBeNull()
    expect(normalizeFqdn('-bad.com')).toBeNull()
    expect(normalizeFqdn('bücher.de')).toBe('xn--bcher-kva.de')
  })
})

describe('plans', () => {
  it('computes period ends in UTC', () => {
    expect(periodEnd(new Date('2026-01-31T00:00:00Z'), 'yearly').toISOString()).toBe('2027-01-31T00:00:00.000Z')
  })
})

describe('Bachs adapter webhooks', () => {
  const secret = 'whsec_test'
  const adapter = new BachsAdapter()
  const body = Buffer.from(JSON.stringify({ id: 'evt_1', type: 'checkout.completed', data: { checkout_id: 'chk_1', status: 'completed', payment_status: 'paid', amount: '15.00', currency: 'USD', subscription: { subscription_id: 'sub_1' }, customer: { customer_id: 'cust_1' } } }))
  const sign = (ts: number, raw = body) => createHmac('sha256', secret).update(`${ts}.`).update(raw).digest('hex')
  beforeAll(() => { process.env.BACHS_WEBHOOK_SECRET = secret })

  it('accepts a valid V2 signature and normalizes the event', () => {
    const ts = Math.floor(Date.now() / 1000)
    const { eventId, payload } = adapter.verifyWebhook(body, { 'x-bachs-signature-v2': `t=${ts},v1=${sign(ts)}` })
    expect(eventId).toBe('evt_1')
    expect(adapter.normalizeEvent(payload)).toMatchObject({ type: 'checkout.paid', providerCheckoutId: 'chk_1', providerSubscriptionId: 'sub_1', providerCustomerId: 'cust_1', amountMinor: 1500, currency: 'USD' })
  })
  it('accepts any matching v1 during secret rotation', () => {
    const ts = Math.floor(Date.now() / 1000)
    expect(() => adapter.verifyWebhook(body, { 'x-bachs-signature-v2': `t=${ts},v1=${'0'.repeat(64)},v1=${sign(ts)}` })).not.toThrow()
  })
  it('rejects a bad signature, tampered body, and stale timestamp', () => {
    const ts = Math.floor(Date.now() / 1000)
    expect(() => adapter.verifyWebhook(body, { 'x-bachs-signature-v2': `t=${ts},v1=${'0'.repeat(64)}` })).toThrow(/signature/i)
    expect(() => adapter.verifyWebhook(Buffer.from('{"id":"evt_2"}'), { 'x-bachs-signature-v2': `t=${ts},v1=${sign(ts)}` })).toThrow(/signature/i)
    const old = ts - 3600
    expect(() => adapter.verifyWebhook(body, { 'x-bachs-signature-v2': `t=${old},v1=${sign(old)}` })).toThrow(/stale/i)
  })
  it('supports the legacy header pair', () => {
    const ts = Math.floor(Date.now() / 1000)
    expect(() => adapter.verifyWebhook(body, { 'x-bachs-timestamp': String(ts), 'x-bachs-signature': sign(ts) })).not.toThrow()
  })
})

describe('Bachs checkout.completed without payment', () => {
  it('is ignored unless payment_status is paid', () => {
    const a = new BachsAdapter()
    expect(a.normalizeEvent({ id: 'e', type: 'checkout.completed', data: { checkout_id: 'c', payment_status: 'no_payment_required' } }).type).toBe('ignored')
  })
})

describe('Bachs saved-card events', () => {
  const a = new BachsAdapter()
  it('normalizes payment_method.saved without exposing more than the card summary', () => {
    const e = a.normalizeEvent({ id: 'e1', type: 'payment_method.saved', data: { payment_method_id: 'pm_1', customer: { customer_id: 'cust_1' }, card_brand: 'visa', card_last4: '4242', card_exp_month: 12, card_exp_year: 2030 } })
    expect(e).toMatchObject({ type: 'payment_method.saved', providerMethodId: 'pm_1', providerCustomerId: 'cust_1', card: { brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030 } })
  })
  it('settles an off-session charge by charge id and ignores checkout-bound collections', () => {
    expect(a.normalizeEvent({ id: 'e2', type: 'collection.succeeded', data: { charge_id: 'ch_1', amount: '12.12', currency: 'USD' } })).toMatchObject({ type: 'payment.succeeded', providerPaymentId: 'ch_1', amountMinor: undefined })
    expect(a.normalizeEvent({ id: 'e3', type: 'collection.succeeded', data: { charge_id: 'ch_1', checkout_id: 'chk_1' } }).type).toBe('ignored')
  })
})
