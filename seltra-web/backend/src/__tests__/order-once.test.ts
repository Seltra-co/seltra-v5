import { createOrderOnce } from '../orders/order-once'

const tx = { $executeRaw: jest.fn(), order: { findFirst: jest.fn(), create: jest.fn() } }
const mockDb = { $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)) }
jest.mock('../db', () => ({ get prisma() { return mockDb } }))

const data = { tenantId: 't1', customerEmail: 'a@b.co', totalAmount: 10, currency: 'GHS', status: 'pending', paystackRef: 'ref-1', items: [] }

describe('making the order for a payment reference once', () => {
  beforeEach(() => { jest.clearAllMocks(); tx.order.findFirst.mockResolvedValue(null); tx.order.create.mockResolvedValue({ id: 'o1', ...data }) })

  it('takes a lock for the reference, then makes the order', async () => {
    const result = await createOrderOnce('ref-1', data as never)
    expect(result).toEqual({ order: expect.objectContaining({ id: 'o1' }), created: true })
    const lock = tx.$executeRaw.mock.calls[0]
    expect(lock[1]).toBe('order-ref:ref-1')
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.order.create.mock.invocationCallOrder[0])
  })

  it('returns the order that is already there and makes no second one', async () => {
    tx.order.findFirst.mockResolvedValue({ id: 'first' })
    const result = await createOrderOnce('ref-1', data as never)
    expect(result).toEqual({ order: { id: 'first' }, created: false })
    expect(tx.order.create).not.toHaveBeenCalled()
  })
})
