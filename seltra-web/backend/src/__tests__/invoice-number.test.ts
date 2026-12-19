import { Prisma } from '@prisma/client'
import { InvoicesService } from '../invoices/invoices.service'

const mockDb = {
  tenant: { findFirst: jest.fn() },
  invoice: { findMany: jest.fn(), findUnique: jest.fn(), count: jest.fn(), create: jest.fn() },
}
jest.mock('../db', () => ({ get prisma() { return mockDb } }))
const db = mockDb

const clash = () => new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' })
const body = { customerName: 'Ama', customerEmail: 'ama@example.com', items: [{ description: 'Tote', quantity: 1, unitPrice: 10 }] }

describe('invoice numbers', () => {
  const service = new InvoicesService(
    { verifyAsync: jest.fn().mockResolvedValue({ sub: 'u1' }) } as never,
    {} as never,
    { recordForTenant: jest.fn() } as never,
    { emit: jest.fn().mockResolvedValue(undefined) } as never,
  )
  beforeEach(() => {
    jest.clearAllMocks()
    db.tenant.findFirst.mockResolvedValue({ id: 't1' })
    db.invoice.findUnique.mockResolvedValue(null)
    db.invoice.findMany.mockResolvedValue([])
    db.invoice.count.mockResolvedValue(0)
    db.invoice.create.mockImplementation(async ({ data }: { data: { number: string } }) => ({ ...data, items: [] }))
  })

  it('starts at INV-00001', async () => {
    expect((await service.create('Bearer x', body)).number).toBe('INV-00001')
  })

  it('goes one past the highest number, so deleting an invoice never causes a repeat', async () => {
    // Three were made, the first was deleted: two remain, but INV-00003 is taken.
    db.invoice.findMany.mockResolvedValue([{ number: 'INV-00003' }, { number: 'INV-00002' }])
    db.invoice.count.mockResolvedValue(2)
    expect((await service.create('Bearer x', body)).number).toBe('INV-00004')
  })

  it('takes the next free number when another invoice grabbed the same one a moment earlier', async () => {
    db.invoice.create.mockRejectedValueOnce(clash()).mockRejectedValueOnce(clash())
    const invoice = await service.create('Bearer x', body)
    expect(db.invoice.create).toHaveBeenCalledTimes(3)
    expect(invoice.number).toBe('INV-00003')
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
