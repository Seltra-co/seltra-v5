import { Prisma } from '@prisma/client'
import { InvoicesService } from '../invoices/invoices.service'

const mockDb = {
  tenant: { findFirst: jest.fn() },
  invoice: { findMany: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), count: jest.fn(), create: jest.fn(), deleteMany: jest.fn() },
  $queryRaw: jest.fn(),
}
jest.mock('../db', () => ({ get prisma() { return mockDb } }))
const db = mockDb

const clash = () => new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' })
const body = { customerName: 'Ama', customerEmail: 'ama@example.com', items: [{ description: 'Tote', quantity: 1, unitPrice: 10 }] }

describe('invoice numbers', () => {
  const emit = jest.fn().mockResolvedValue(undefined)
  const service = new InvoicesService(
    { verifyAsync: jest.fn().mockResolvedValue({ sub: 'u1' }) } as never,
    {} as never,
    { recordForTenant: jest.fn() } as never,
    { emit } as never,
  )
  // The store's counter, as the database would keep it.
  let counter = 0
  beforeEach(() => {
    jest.clearAllMocks()
    counter = 0
    db.tenant.findFirst.mockResolvedValue({ id: 't1' })
    db.invoice.findUnique.mockResolvedValue(null)
    db.invoice.findMany.mockResolvedValue([])
    db.invoice.count.mockResolvedValue(0)
    db.$queryRaw.mockImplementation(async (_sql: unknown, floor: number, skip: number) => { counter = Math.max(counter, floor) + 1 + skip; return [{ invoiceCounter: counter }] })
    db.invoice.create.mockImplementation(async ({ data }: { data: { number: string } }) => ({ ...data, items: [] }))
  })

  it('starts at INV-00001', async () => {
    expect((await service.create('Bearer x', body)).number).toBe('INV-00001')
  })

  it('counts up from the store counter, whatever was deleted', async () => {
    counter = 5 // five were made; the last three were deleted, so only two remain
    db.invoice.findMany.mockResolvedValue([{ number: 'INV-00002' }, { number: 'INV-00001' }])
    db.invoice.count.mockResolvedValue(2)
    expect((await service.create('Bearer x', body)).number).toBe('INV-00006')
  })

  it('starts the counter from invoices that existed before it did', async () => {
    db.invoice.findMany.mockResolvedValue([{ number: 'INV-00007' }, { number: 'INV-00003' }])
    db.invoice.count.mockResolvedValue(2)
    expect((await service.create('Bearer x', body)).number).toBe('INV-00008')
  })

  it('takes the next free number when the database refuses a repeat', async () => {
    db.invoice.create.mockRejectedValueOnce(clash()).mockRejectedValueOnce(clash())
    const invoice = await service.create('Bearer x', body)
    expect(db.invoice.create).toHaveBeenCalledTimes(3)
    expect(invoice.number).toBe('INV-00006')
  })

  it('two confirms of the same request at once make one invoice', async () => {
    db.invoice.create.mockRejectedValueOnce(clash())
    db.invoice.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'same', tenantId: 't1', number: 'INV-00001', items: [] })
    const invoice = await service.create('Bearer x', body, { id: 'same' })
    expect(invoice.number).toBe('INV-00001')
    expect(db.invoice.create).toHaveBeenCalledTimes(1)
  })

  it('stops with a clear message instead of looping forever', async () => {
    db.invoice.create.mockRejectedValue(clash())
    await expect(service.create('Bearer x', body)).rejects.toThrow(/Could not number/)
    expect(db.invoice.create).toHaveBeenCalledTimes(8)
  })

  it('does not hide other database errors', async () => {
    db.invoice.create.mockRejectedValue(new Error('connection lost'))
    await expect(service.create('Bearer x', body)).rejects.toThrow('connection lost')
    expect(db.invoice.create).toHaveBeenCalledTimes(1)
  })
})

describe('deleting an invoice', () => {
  const emit = jest.fn().mockResolvedValue(undefined)
  const service = new InvoicesService(
    { verifyAsync: jest.fn().mockResolvedValue({ sub: 'u1' }) } as never,
    {} as never,
    { recordForTenant: jest.fn() } as never,
    { emit } as never,
  )
  beforeEach(() => {
    jest.clearAllMocks()
    db.tenant.findFirst.mockResolvedValue({ id: 't1' })
    db.invoice.deleteMany.mockResolvedValue({ count: 1 })
  })

  it.each(['draft', 'sent', 'paid'])('deletes a %s invoice, scoped to the merchant\'s own store', async (status) => {
    db.invoice.findFirst.mockResolvedValue({ id: 'i1', number: 'INV-00002', status, total: 950, customerEmail: 'a@b.co' })
    await expect(service.remove('Bearer x', 'i1', 't1')).resolves.toEqual({ deleted: true, id: 'i1', number: 'INV-00002' })
    expect(db.invoice.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ tenantId: 't1' }) }))
    expect(db.invoice.deleteMany).toHaveBeenCalledWith({ where: { id: 'i1', tenantId: 't1' } })
  })

  it('says not found for an invoice that is not in this store, and deletes nothing', async () => {
    db.invoice.findFirst.mockResolvedValue(null)
    await expect(service.remove('Bearer x', 'other-store-invoice', 't1')).rejects.toThrow('Invoice not found')
    expect(db.invoice.deleteMany).not.toHaveBeenCalled()
  })
})
