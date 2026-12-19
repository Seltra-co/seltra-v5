const mockDb: Record<string, any> = {
  product: { findMany: jest.fn() },
  order: { findFirst: jest.fn(), create: jest.fn() },
  $executeRaw: jest.fn(),
  $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(mockDb)),
}
jest.mock('../db', () => ({ get prisma() { return mockDb } }))
jest.mock('../store/products.service', () => ({ decrementStock: jest.fn(async () => undefined) }))
import { decrementStock } from '../store/products.service'

import { OrdersService } from '../orders/orders.service'

const CATALOGUE = [{ id: 'p1', name: 'Shea butter', price: { toString: () => '150', valueOf: () => 150 } as unknown as number }]

function service() {
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_unit'
  const events = { recordForTenant: jest.fn(async () => undefined) }
  const agent = { onOrderCreated: jest.fn(async () => undefined) }
  return new OrdersService({} as never, events as never, agent as never)
}

// The browser claims the product costs 1 and the total is 1.
const payload = {
  reference: 'ref_1', tenantId: 't1', customerEmail: 'ama@example.com', currency: 'GHS', totalAmount: 1,
  cart: [{ product: { id: 'p1', name: 'Shea butter', price: '1' }, quantity: 2 }],
}

function paystackSays(data: Record<string, unknown>) {
  return jest.fn(async () => new Response(JSON.stringify({ status: true, data }), { status: 200 }))
}

describe('storefront order payment integrity', () => {
  const realFetch = global.fetch
  beforeEach(() => {
    jest.clearAllMocks()
    mockDb.product.findMany.mockResolvedValue(CATALOGUE)
    mockDb.order.findFirst.mockResolvedValue(null)
    mockDb.order.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'o1', ...data }))
  })
  afterEach(() => { global.fetch = realFetch })

  it('charges the catalogue price, not the price the browser sends', async () => {
    const fetcher = jest.fn(async () => new Response(JSON.stringify({ status: true, data: { authorization_url: 'https://pay' } }), { status: 200 }))
    global.fetch = fetcher as unknown as typeof fetch
    await service().initialize(payload)
    const body = JSON.parse(String((fetcher.mock.calls[0] as unknown[] as [string, RequestInit])[1].body))
    expect(body.amount).toBe(30000)
    expect(body.metadata.tenantId).toBe('t1')
    expect(mockDb.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ tenantId: 't1', status: 'active' }) }))
  })

  it('refuses a product from another store or a silly quantity', async () => {
    global.fetch = jest.fn() as unknown as typeof fetch
    mockDb.product.findMany.mockResolvedValue([])
    await expect(service().initialize(payload)).resolves.toMatchObject({ success: false })
    mockDb.product.findMany.mockResolvedValue(CATALOGUE)
    await expect(service().initialize({ ...payload, cart: [{ ...payload.cart[0], quantity: 0 }] })).resolves.toMatchObject({ success: false })
    await expect(service().initialize({ ...payload, cart: [{ ...payload.cart[0], quantity: 5000 }] })).resolves.toMatchObject({ success: false })
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('saves no order when the amount paid is less than the cart costs', async () => {
    global.fetch = paystackSays({ status: 'success', reference: 'ref_1', amount: 200, currency: 'GHS', metadata: { tenantId: 't1' } }) as unknown as typeof fetch
    await expect(service().verifyAndSave(payload)).resolves.toMatchObject({ success: false })
    expect(mockDb.order.create).not.toHaveBeenCalled()
  })

  it('saves no order for a payment made to another store', async () => {
    global.fetch = paystackSays({ status: 'success', reference: 'ref_1', amount: 30000, currency: 'GHS', metadata: { tenantId: 'other' } }) as unknown as typeof fetch
    await expect(service().verifyAndSave(payload)).resolves.toMatchObject({ success: false })
    expect(mockDb.order.create).not.toHaveBeenCalled()
  })

  it('saves no order when Paystack cannot be reached', async () => {
    global.fetch = jest.fn(async () => { throw new Error('network down') }) as unknown as typeof fetch
    await expect(service().verifyAndSave(payload)).resolves.toMatchObject({ success: false })
    expect(mockDb.order.create).not.toHaveBeenCalled()
  })

  it('saves the server-priced cart when the payment matches', async () => {
    global.fetch = paystackSays({ status: 'success', reference: 'ref_1', amount: 30000, currency: 'GHS', metadata: { tenantId: 't1' } }) as unknown as typeof fetch
    await expect(service().verifyAndSave(payload)).resolves.toMatchObject({ success: true, orderId: 'o1' })
    const saved = mockDb.order.create.mock.calls[0][0].data
    expect(saved.totalAmount).toBe(300)
    expect(saved.items[0]).toMatchObject({ productId: 'p1', price: '150', quantity: 2 })
  })

  it('when the browser and the provider confirm the same payment at once, one order is made and stock moves once', async () => {
    global.fetch = paystackSays({ status: 'success', reference: 'ref_1', amount: 30000, currency: 'GHS', metadata: { tenantId: 't1' } }) as unknown as typeof fetch
    // Nothing there when this arrival first looks; by the time it holds the lock, the other arrival has made the order.
    mockDb.order.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'first' })
    await expect(service().verifyAndSave(payload)).resolves.toMatchObject({ success: true, orderId: 'first', message: 'Order already confirmed' })
    expect(mockDb.order.create).not.toHaveBeenCalled()
    expect(decrementStock).not.toHaveBeenCalled()
  })
})
