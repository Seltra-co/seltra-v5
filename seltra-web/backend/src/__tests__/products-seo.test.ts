import { ProductsService } from '../store/products.service'

type Row = Record<string, unknown>
const mockDb = {
  tenant: { findUnique: jest.fn() },
  user: { findUnique: jest.fn() },
  product: { count: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(), updateMany: jest.fn(), update: jest.fn(), findUniqueOrThrow: jest.fn() },
  category: { createMany: jest.fn() },
  $transaction: jest.fn(),
}
jest.mock('../db', () => ({ get prisma() { return mockDb } }))
const db = mockDb

const row = (over: Row = {}): Row => ({
  id: 'p1', tenantId: 't1', name: 'Accra Tote', description: 'Roomy leather tote.', price: '450.00', compareAtPrice: null, currency: 'GHS', category: 'Bags', sku: null,
  quantity: null, trackInventory: false, status: 'active', seoTitle: 'Accra Tote | Adwoa Leather', seoDescription: 'Roomy leather tote. Order online from Adwoa Leather.',
  tags: [], manualFields: [], version: 1, source: 'merchant', images: [], variants: [], ...over,
})

describe('product search text is automatic until the merchant writes their own', () => {
  const service = new ProductsService()
  let updateData: Row = {}

  beforeEach(() => {
    jest.clearAllMocks()
    updateData = {}
    db.tenant.findUnique.mockResolvedValue({ name: 'Adwoa Leather' })
    db.user.findUnique.mockResolvedValue({ plan: 'premium' })
    db.product.count.mockResolvedValue(0)
    db.product.findUnique.mockResolvedValue(null)
    db.product.create.mockImplementation(async ({ data }: { data: Row }) => ({ ...row(), ...data, images: [], variants: [] }))
    db.product.updateMany.mockImplementation(async ({ data }: { data: Row }) => { updateData = data; return { count: 1 } })
    db.product.findUniqueOrThrow.mockImplementation(async () => row({ ...updateData, manualFields: updateData.manualFields ?? [] }))
    db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db))
  })

  it('writes the title and description on a new product', async () => {
    const created = await service.create({ id: 't1', ownerId: 'u1' }, { name: 'Osu Wallet', price: '120', description: 'Slim cardholder wallet.', category: 'Accessories' })
    const data = db.product.create.mock.calls[0][0].data
    expect(data.seoTitle).toBe('Osu Wallet | Adwoa Leather')
    expect(data.seoDescription).toBe('Slim cardholder wallet. Order online from Adwoa Leather.')
    expect(created.seoCustom).toBe(false)
  })

  it('keeps the merchant\'s own words when they typed them', async () => {
    await service.create({ id: 't1', ownerId: 'u1' }, { name: 'Osu Wallet', price: '120', seoTitle: 'Best wallet in Accra', seoDescription: 'Buy it now.' })
    const data = db.product.create.mock.calls[0][0].data
    expect(data.seoTitle).toBe('Best wallet in Accra')
    expect(data.seoDescription).toBe('Buy it now.')
  })

  it('rewrites automatic text when the name changes, and does not mark it as typed by hand', async () => {
    db.product.findFirst.mockResolvedValue(row())
    await service.update('t1', 'p1', { name: 'Accra Tote Large' })
    expect(updateData.seoTitle).toBe('Accra Tote Large | Adwoa Leather')
    expect(updateData.manualFields).toEqual(['name'])
  })

  it('leaves text the merchant wrote alone when the name changes', async () => {
    db.product.findFirst.mockResolvedValue(row({ seoTitle: 'Mine', seoDescription: 'Mine too', manualFields: ['seoTitle', 'seoDescription'] }))
    await service.update('t1', 'p1', { name: 'Accra Tote Large' })
    expect(updateData).not.toHaveProperty('seoTitle')
    expect(updateData.manualFields).toEqual(['seoTitle', 'seoDescription', 'name'])
  })

  it('clearing the text hands it back to automatic', async () => {
    db.product.findFirst.mockResolvedValue(row({ seoTitle: 'Mine', seoDescription: 'Mine too', manualFields: ['seoTitle', 'seoDescription'] }))
    await service.update('t1', 'p1', { seoTitle: null, seoDescription: null })
    expect(updateData.seoTitle).toBe('Accra Tote | Adwoa Leather')
    expect(updateData.seoDescription).toBe('Roomy leather tote. Order online from Adwoa Leather.')
    expect(updateData.manualFields).toEqual([])
  })

  it('fills in missing text on a product made before it was automatic, whatever else is edited', async () => {
    db.product.findFirst.mockResolvedValue(row({ seoTitle: null, seoDescription: null }))
    await service.update('t1', 'p1', { price: '500' })
    expect(updateData.seoTitle).toBe('Accra Tote | Adwoa Leather')
    expect(updateData.manualFields).toEqual(['price'])
  })

  it('typing new text marks it as the merchant\'s own', async () => {
    db.product.findFirst.mockResolvedValue(row())
    await service.update('t1', 'p1', { seoTitle: 'Handmade tote bag Ghana' })
    expect(updateData.seoTitle).toBe('Handmade tote bag Ghana')
    expect(updateData.manualFields).toEqual(['seoTitle'])
  })

  it('does nothing when nothing changed', async () => {
    db.product.findFirst.mockResolvedValue(row())
    await service.update('t1', 'p1', { name: 'Accra Tote' })
    expect(db.product.updateMany).not.toHaveBeenCalled()
  })

  it('shows what automatic text would be, for the form', async () => {
    db.product.findFirst.mockResolvedValue(row({ seoTitle: null, seoDescription: null }))
    const product = await service.get('t1', 'p1')
    expect(product.seoAuto.seoTitle).toBe('Accra Tote | Adwoa Leather')
    expect(product.seoCustom).toBe(false)
  })
})
