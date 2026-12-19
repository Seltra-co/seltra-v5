import { BadGatewayException, UnauthorizedException } from '@nestjs/common'
import { createHmac } from 'crypto'

// In-memory tables for the checkout → payment → settlement path. Every awaited call yields, so concurrent
// settlements really interleave; $transaction runs one at a time, like the per-order advisory lock.
type OrderRow = {
  id: string; tenantId: string; customerId: string | null; customerEmail: string; customerName: string | null; customerPhone: string | null
  totalAmount: number; currency: string; status: string; paymentRef: string | null; items: unknown; timeline: unknown
  merchantAmount: unknown; seltraFee: unknown; disbursed: boolean; createdAt: Date
}
const orders: OrderRow[] = []
const ledgerTxs: Array<{ orderId: string; amount: unknown }> = []
const stockCalls: Array<{ tenantId: string; lines: unknown }> = []
let lockTail: Promise<unknown> = Promise.resolve()
let nextId = 1
const tick = () => new Promise((resolve) => setImmediate(resolve))

const orderApi = {
  findFirst: async ({ where }: { where: { paymentRef?: string; tenantId?: string } }) => {
    await tick()
    return orders.find((o) => o.paymentRef === where.paymentRef && (!where.tenantId || o.tenantId === where.tenantId)) ?? null
  },
  findUnique: async ({ where }: { where: { id: string } }) => { await tick(); return orders.find((o) => o.id === where.id) ?? null },
  findMany: async () => { await tick(); return orders.filter((o) => o.paymentRef?.startsWith('sf_') && o.merchantAmount === null).map((o) => ({ paymentRef: o.paymentRef })) },
  create: async ({ data }: { data: Partial<OrderRow> }) => {
    await tick()
    const row = { id: `order-${nextId++}`, customerId: null, customerName: null, customerPhone: null, merchantAmount: null, seltraFee: null, disbursed: false, createdAt: new Date(), timeline: null, ...data } as OrderRow
    orders.push(row)
    return row
  },
  update: async ({ where, data }: { where: { id: string }; data: Partial<OrderRow> }) => {
    await tick()
    const row = orders.find((o) => o.id === where.id)!
    Object.assign(row, data)
    return { ...row }
  },
  delete: async ({ where }: { where: { id: string } }) => { orders.splice(orders.findIndex((o) => o.id === where.id), 1) },
}
const db = {
  order: orderApi,
  ledgerTransaction: {
    findFirst: async ({ where }: { where: { orderId: string } }) => { await tick(); return ledgerTxs.find((t) => t.orderId === where.orderId) ?? null },
    create: async ({ data }: { data: { orderId: string; amount: unknown } }) => { await tick(); ledgerTxs.push(data); return data },
  },
  merchantLedger: { upsert: async () => { await tick(); return { id: 'ledger-1' } } },
  platformFee: { upsert: async () => ({}) },
  paystackEvent: { updateMany: async () => ({ count: 0 }) },
  customer: { upsert: async () => ({ id: 'customer-1' }) },
  $executeRaw: async () => 1,
}

jest.mock('../db', () => ({
  prisma: {
    ...db,
    tenant: { findUnique: async () => ({ id: 'tenant-1', slug: 'kente', name: 'Kente', status: 'active' }) },
    product: { findMany: async () => [{ id: 'p1', slug: 'kente-scarf', name: 'Kente scarf', price: { toString: () => '120.00' }, currency: 'GHS', trackInventory: true, quantity: 5 }] },
    deployment: { findFirst: async () => null },
    $transaction: (work: (tx: unknown) => Promise<unknown>) => {
      const run = lockTail.then(() => work(db))
      lockTail = run.catch(() => undefined)
      return run
    },
  },
  DeploymentStatus: { LIVE: 'LIVE' },
}))
jest.mock('../store/products.service', () => ({
  decrementStock: async (tenantId: string, lines: unknown) => { stockCalls.push({ tenantId, lines }) },
}))

import { verifyMoolreSignature } from '../payment/moolre.service'
import { confirmationPageUrl, PaymentService, RETURN_SIGNATURE_PARAM, verifiedReturnUrl, withReturnParams } from '../payment/payment.service'
import { paymentUrlFields, safeReturnUrl, StorefrontService } from '../storefront/storefront.service'

const moolre = {
  generatePaymentLink: jest.fn(),
  checkPaymentStatus: jest.fn(),
}
const events = { recordForTenant: jest.fn() }
const agent = { onPaymentConfirmed: jest.fn(async () => null) }
const payments = () => new PaymentService({} as never, moolre as never, {} as never, events as never, agent as never, {} as never)

const sign = (body: string, secret: string, t = Math.floor(Date.now() / 1000)) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`

beforeEach(() => {
  orders.length = 0
  ledgerTxs.length = 0
  stockCalls.length = 0
  moolre.generatePaymentLink.mockReset()
  moolre.checkPaymentStatus.mockReset()
  events.recordForTenant.mockReset()
  agent.onPaymentConfirmed.mockClear()
  process.env.PAYMENT_PROVIDER = 'moolre'
  delete process.env.MOOLRE_WEBHOOK_SECRET
  jest.spyOn(console, 'log').mockImplementation(() => undefined)
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => jest.restoreAllMocks())

describe('Moolre callback signature', () => {
  const body = '{"status":1,"data":{"externalref":"sf_1"}}'
  it('accepts the documented signature over the raw body', () => {
    expect(verifyMoolreSignature(body, sign(body, 'wallet-secret'), 'wallet-secret')).toBe(true)
  })
  it('refuses a changed body, a wrong secret, an old timestamp and a malformed header', () => {
    expect(verifyMoolreSignature(body.replace('sf_1', 'sf_2'), sign(body, 'wallet-secret'), 'wallet-secret')).toBe(false)
    expect(verifyMoolreSignature(body, sign(body, 'other'), 'wallet-secret')).toBe(false)
    expect(verifyMoolreSignature(body, sign(body, 'wallet-secret', Math.floor(Date.now() / 1000) - 301), 'wallet-secret')).toBe(false)
    expect(verifyMoolreSignature(body, 'v1=abc', 'wallet-secret')).toBe(false)
    expect(verifyMoolreSignature(body, undefined, 'wallet-secret')).toBe(false)
  })
})

describe('return addresses and payment URL fields', () => {
  it('only accepts https, or http on this machine', () => {
    expect(safeReturnUrl('https://kente.seltra.co/checkout?status=complete')).toBe('https://kente.seltra.co/checkout?status=complete')
    expect(safeReturnUrl('http://localhost:5173/cart')).toBe('http://localhost:5173/cart')
    expect(safeReturnUrl('http://evil.example/cart')).toBeUndefined()
    expect(safeReturnUrl('javascript:alert(1)')).toBeUndefined()
    expect(safeReturnUrl('https://user:pw@kente.seltra.co/')).toBeUndefined()
  })
  it('adds the reference under both names apps read, keeping their own parameters', () => {
    const url = new URL(withReturnParams('https://kente.seltra.co/checkout?status=complete', 'sf_abc'))
    expect(url.searchParams.get('status')).toBe('complete')
    expect(url.searchParams.get('reference')).toBe('sf_abc')
    expect(url.searchParams.get('trxref')).toBe('sf_abc')
  })
  it('builds the Seltra confirmation page address on the Seltra domain', () => {
    // SELTRA_FRONTEND_URL wins over FRONTEND_URL, so a developer's own setting must not leak into this test.
    const previous = process.env.SELTRA_FRONTEND_URL
    delete process.env.SELTRA_FRONTEND_URL
    process.env.FRONTEND_URL = 'https://seltra.co/'
    const url = new URL(confirmationPageUrl('kente', 'sf_abc'))
    delete process.env.FRONTEND_URL
    if (previous !== undefined) process.env.SELTRA_FRONTEND_URL = previous
    expect(url.toString()).toBe('https://seltra.co/store/kente/order/success?reference=sf_abc')
  })

  it('signs the return address so the confirmation page only links back where this backend sent it', () => {
    const savedSecret = process.env.JWT_SECRET
    process.env.JWT_SECRET = 'test-secret-for-return-signature-0123456789'
    try {
      const page = new URL(confirmationPageUrl('kente', 'sf_abc', 'https://kente.seltra.co/checkout'))
      const back = page.searchParams.get('return')!
      const signature = page.searchParams.get(RETURN_SIGNATURE_PARAM)!
      expect(signature).toBeTruthy()
      expect(verifiedReturnUrl('sf_abc', back, signature)).toBe(back)
      expect(verifiedReturnUrl('sf_abc', 'https://evil.example/phish', signature)).toBeNull()
      expect(verifiedReturnUrl('sf_other', back, signature)).toBeNull()
      expect(verifiedReturnUrl('sf_abc', back, undefined)).toBeNull()
      expect(verifiedReturnUrl('sf_abc', back, 'x'.repeat(signature.length))).toBeNull()
    } finally {
      if (savedSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = savedSecret
    }
  })

  it('names the payment address every way the stored apps look for it', () => {
    expect(paymentUrlFields('https://pos.moolre.com/x')).toEqual({
      url: 'https://pos.moolre.com/x', checkoutUrl: 'https://pos.moolre.com/x', paymentUrl: 'https://pos.moolre.com/x',
      redirectUrl: 'https://pos.moolre.com/x', authorizationUrl: 'https://pos.moolre.com/x', authorization_url: 'https://pos.moolre.com/x',
    })
  })
})

describe('generated-app checkout through Moolre', () => {
  const storefront = () => new StorefrontService({ initialize: jest.fn(), confirmStorefrontCheckout: jest.fn() } as never, payments())
  const checkoutBody = { customerEmail: 'ama@example.com', items: [{ productId: 'p1', quantity: 2 }], callbackUrl: 'https://kente.seltra.co/order/confirmation' }

  it('opens a Moolre payment for the server total and sends the customer to Seltra’s confirmation page', async () => {
    moolre.generatePaymentLink.mockResolvedValue({ success: true, paymentUrl: 'https://pos.moolre.com/pay/1', reference: 'x' })
    const result = await storefront().checkout('kente', checkoutBody as never, '1.1.1.1')
    expect(result).toMatchObject({ success: true, provider: 'moolre', url: 'https://pos.moolre.com/pay/1', authorizationUrl: 'https://pos.moolre.com/pay/1', totalAmount: 240, currency: 'GHS' })
    const call = moolre.generatePaymentLink.mock.calls[0][0]
    expect(call).toMatchObject({ amount: 240, currency: 'GHS', reference: result.reference })
    const landing = new URL(call.redirectUrl)
    expect(landing.pathname).toBe('/store/kente/order/success')
    expect(landing.searchParams.get('reference')).toBe(result.reference)
    const back = new URL(landing.searchParams.get('return')!)
    expect(back.origin + back.pathname).toBe('https://kente.seltra.co/order/confirmation')
    expect(back.searchParams.get('reference')).toBe(result.reference)
    expect(result.reference).toMatch(/^sf_[a-f0-9]{32}$/)
    expect(orders).toHaveLength(1)
    expect(orders[0]).toMatchObject({ status: 'pending', merchantAmount: null, totalAmount: 240, paymentRef: result.reference, provider: 'moolre' })
    expect(stockCalls).toHaveLength(0) // stock moves only once the money has arrived
  })

  it('removes the pending order and says so plainly when Moolre cannot open a payment', async () => {
    moolre.generatePaymentLink.mockResolvedValue({ success: false, reference: 'x', error: 'AIN05' })
    await expect(storefront().checkout('kente', checkoutBody as never, '1.1.1.2')).rejects.toBeInstanceOf(BadGatewayException)
    expect(orders).toHaveLength(0)
  })

  it('accepts the product slug an app planned with, and charges the real product', async () => {
    moolre.generatePaymentLink.mockResolvedValue({ success: true, paymentUrl: 'https://pos.moolre.com/pay/3', reference: 'x' })
    const result = await storefront().checkout('kente', { ...checkoutBody, items: [{ productId: 'kente-scarf', quantity: 1 }] } as never, '1.1.1.4')
    expect(result).toMatchObject({ totalAmount: 120, items: [{ productId: 'p1', quantity: 1 }] })
  })

  it('falls back to the page that asked when the app gave no return address', async () => {
    moolre.generatePaymentLink.mockResolvedValue({ success: true, paymentUrl: 'https://pos.moolre.com/pay/2', reference: 'x' })
    await storefront().checkout('kente', { ...checkoutBody, callbackUrl: undefined } as never, '1.1.1.3', 'https://kente.seltra.co')
    const landing = new URL(moolre.generatePaymentLink.mock.calls[0][0].redirectUrl)
    expect(new URL(landing.searchParams.get('return')!).origin).toBe('https://kente.seltra.co')
  })
})

describe('settling a Moolre payment', () => {
  const pendingOrder = async (total = 240) => {
    const order = await orderApi.create({ data: { tenantId: 'tenant-1', customerEmail: 'ama@example.com', totalAmount: total, currency: 'GHS', status: 'pending', paymentRef: 'sf_ref1', items: [{ productId: 'p1', productName: 'Kente scarf', quantity: 2, price: '120.00' }] } })
    return order
  }

  it('credits the merchant once when the callback, the customer return and the reconciler arrive together', async () => {
    await pendingOrder()
    moolre.checkPaymentStatus.mockResolvedValue({ success: true, status: 'success', txstatus: 1, amount: '240.00' })
    const service = payments()
    const results = await Promise.all([
      service.settleMoolreOrder('sf_ref1', 'webhook'),
      service.settleMoolreOrder('sf_ref1', 'confirm'),
      service.reconcileMoolreOrders(Date.now() + 120_000),
    ])
    expect(results[0].state).toBe('paid')
    expect(results[1].state).toBe('paid')
    expect(ledgerTxs).toHaveLength(1)
    expect(stockCalls).toHaveLength(1)
    expect(events.recordForTenant).toHaveBeenCalledTimes(1)
    expect(orders[0].merchantAmount).not.toBeNull()
  })

  it('never credits on the callback body alone: Moolre must confirm the payment', async () => {
    await pendingOrder()
    moolre.checkPaymentStatus.mockResolvedValue({ success: true, status: 'pending', txstatus: 0 })
    await payments().handleMoolreWebhook({ status: 1, code: 'P01', message: 'ok', data: { externalref: 'sf_ref1', amount: '240' } })
    expect(ledgerTxs).toHaveLength(0)
    expect(orders[0].merchantAmount).toBeNull()
  })

  it('refuses a payment whose amount does not match the order', async () => {
    await pendingOrder()
    moolre.checkPaymentStatus.mockResolvedValue({ success: true, status: 'success', txstatus: 1, amount: '1.00' })
    expect((await payments().settleMoolreOrder('sf_ref1', 'confirm')).state).toBe('mismatch')
    expect(ledgerTxs).toHaveLength(0)
  })

  it('reports a failed payment and keeps the order unpaid', async () => {
    await pendingOrder()
    moolre.checkPaymentStatus.mockResolvedValue({ success: true, status: 'failed', txstatus: 2, reason: 'WRONG_PIN' })
    const confirm = await payments().confirmStorefrontMoolre('sf_ref1', 'tenant-1')
    expect(confirm).toMatchObject({ success: false, status: 'failed' })
    expect(ledgerTxs).toHaveLength(0)
  })

  it('rejects a callback whose signature does not verify when the wallet secret is set', async () => {
    await pendingOrder()
    process.env.MOOLRE_WEBHOOK_SECRET = 'wallet-secret'
    const raw = Buffer.from('{"status":1,"data":{"externalref":"sf_ref1"}}')
    await expect(payments().handleMoolreWebhook({ status: 1, code: 'P01', message: 'ok', data: { externalref: 'sf_ref1' } }, { rawBody: raw, signature: sign(raw.toString(), 'wrong') })).rejects.toBeInstanceOf(UnauthorizedException)
    expect(moolre.checkPaymentStatus).not.toHaveBeenCalled()
  })

  it('accepts a correctly signed callback and settles from Moolre’s answer', async () => {
    await pendingOrder()
    process.env.MOOLRE_WEBHOOK_SECRET = 'wallet-secret'
    moolre.checkPaymentStatus.mockResolvedValue({ success: true, status: 'success', txstatus: 1, amount: '240' })
    const raw = Buffer.from('{"status":1,"data":{"externalref":"sf_ref1"}}')
    await payments().handleMoolreWebhook({ status: 1, code: 'P01', message: 'ok', data: { externalref: 'sf_ref1' } }, { rawBody: raw, signature: sign(raw.toString(), 'wallet-secret') })
    expect(ledgerTxs).toHaveLength(1)
  })

  it('does not confirm another store’s order', async () => {
    await pendingOrder()
    expect(await payments().confirmStorefrontMoolre('sf_ref1', 'tenant-2')).toMatchObject({ success: false, status: 'unknown' })
    expect(moolre.checkPaymentStatus).not.toHaveBeenCalled()
  })
})
