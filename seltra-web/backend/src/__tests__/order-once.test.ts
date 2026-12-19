import { Prisma } from '@prisma/client'
import { createOrderOnce } from '../orders/order-once'

const tx = { $executeRaw: jest.fn(), order: { findFirst: jest.fn(), create: jest.fn() } }
const mockDb = { order: { findFirst: jest.fn() }, $transaction: jest.fn<Promise<unknown>, [(t: typeof tx) => unknown]>(async (fn) => fn(tx)) }
jest.mock('../db', () => ({ get prisma() { return mockDb } }))

const data = { tenantId: 't1', customerEmail: 'a@b.co', totalAmount: 10, currency: 'GHS', status: 'pending', paymentRef: 'ref-1', items: [] }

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

  it('if the database\'s one-order-per-reference rule trips anyway, returns the order that is there', async () => {
    mockDb.$transaction.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' }))
    mockDb.order.findFirst.mockResolvedValueOnce({ id: 'first' })
    expect(await createOrderOnce('ref-1', data as never)).toEqual({ order: { id: 'first' }, created: false })
  })

  it('does not hide other errors', async () => {
    mockDb.$transaction.mockRejectedValueOnce(new Error('connection lost'))
    await expect(createOrderOnce('ref-1', data as never)).rejects.toThrow('connection lost')
  })
})
