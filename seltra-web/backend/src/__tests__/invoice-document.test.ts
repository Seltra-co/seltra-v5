import { NotFoundException } from '@nestjs/common'
import { InvoicesService } from '../invoices/invoices.service'

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const findUnique = jest.fn()

jest.mock('../db', () => ({ prisma: { invoice: { findUnique: (...args: unknown[]) => findUnique(...args) } } }))

const service = new InvoicesService({} as never, {} as never, {} as never, {} as never)

describe('the invoice a customer opens', () => {
  beforeEach(() => {
    findUnique.mockReset().mockResolvedValue({
      id: ID, number: 'INV-00001', status: 'draft', currency: 'GHS', customerName: 'Ama <b>', customerEmail: 'ama@example.com',
      subtotal: 450, tax: 0, discount: 20, total: 430, createdAt: new Date('2026-12-12'), dueDate: null, paidAt: null,
      items: [{ description: 'Soap', quantity: 3, unitPrice: 150, total: 450 }],
      tenant: { name: 'Adwoa Shea Co', contactPhone: '0240000000', city: 'Accra', country: 'Ghana' },
    })
  })

  it('is never found by its number, which other stores also use', async () => {
    await expect(service.renderDocument('INV-00001', 'n')).rejects.toBeInstanceOf(NotFoundException)
    expect(findUnique).not.toHaveBeenCalled()
  })

  it('shows the store’s own details, escaped, with a print button the page’s security rules allow', async () => {
    const html = await service.renderDocument(ID, 'abc123')
    expect(html).toContain('Adwoa Shea Co')
    expect(html).toContain('0240000000 &middot; Accra, Ghana')
    expect(html).toContain('Ama &lt;b&gt;')
    expect(html).toContain('<script nonce="abc123">')
    expect(html).not.toContain('onclick=')
  })
})
