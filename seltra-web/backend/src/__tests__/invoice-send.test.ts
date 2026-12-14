import { BadGatewayException } from '@nestjs/common'
import { invoiceTotals, InvoicesService } from '../invoices/invoices.service'
import { invoiceEmail, newOrderEmail, orderReceiptEmail } from '../resend/transactional-emails'

const mockDb = {
  tenant: { findFirst: jest.fn() },
  invoice: { findFirst: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
}
jest.mock('../db', () => ({ get prisma() { return mockDb } }))
const db = mockDb

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const invoiceRow = (overrides: Record<string, unknown> = {}) => ({
  id: ID, tenantId: 't1', number: 'INV-00001', status: 'draft', currency: 'GHS', customerName: 'Ama', customerEmail: 'ama@example.com',
  subtotal: 450, tax: 0, discount: 20, total: 430, createdAt: new Date('2026-12-12'), dueDate: new Date('2026-12-24'), sentAt: null, paidAt: null,
  items: [{ description: 'Shea butter', quantity: 3, unitPrice: 150, total: 450 }],
  tenant: { name: 'Adwoa Shea Co', owner: { email: 'owner@example.com' } },
  ...overrides,
})

describe('sending an invoice', () => {
  const sendInvoice = jest.fn()
  const record = jest.fn()
  const service = new InvoicesService(
    { verifyAsync: jest.fn().mockResolvedValue({ sub: 'u1' }) } as never,
    { sendInvoice } as never,
    { recordForTenant: record } as never,
    {} as never,
  )
  const saved = { ...process.env }

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.SELTRA_FRONTEND_URL = 'https://commerce.seltra.co'
    db.tenant.findFirst.mockResolvedValue({ id: 't1' })
    db.invoice.findFirst.mockResolvedValue(invoiceRow())
    db.invoice.updateMany.mockResolvedValue({ count: 1 })
    db.invoice.findUnique.mockResolvedValue({ ...invoiceRow(), status: 'sent', sentAt: new Date() })
    sendInvoice.mockResolvedValue(undefined)
  })
  afterAll(() => { process.env = saved })

  it('claims the invoice, emails it once with public links, and replies go to the merchant', async () => {
    const result = await service.send('Bearer x', ID, 't1')
    expect(db.invoice.updateMany).toHaveBeenCalledWith({ where: { id: ID, sentAt: null }, data: expect.objectContaining({ status: 'sent' }) })
    expect(sendInvoice).toHaveBeenCalledTimes(1)
    const email = sendInvoice.mock.calls[0][0]
    expect(email.viewUrl).toBe(`https://commerce.seltra.co/api/v5/invoices/${ID}/pdf`)
    expect(email.downloadUrl).toBe(`https://commerce.seltra.co/api/v5/invoices/${ID}/pdf?print=1`)
    expect(email.replyTo).toBe('owner@example.com')
    expect(result.alreadySent).toBe(false)
  })

  it('does not email again once it was sent', async () => {
    db.invoice.findFirst.mockResolvedValue(invoiceRow({ status: 'sent', sentAt: new Date('2026-12-14T12:00:00Z') }))
    const result = await service.send('Bearer x', ID, 't1')
    expect(result.alreadySent).toBe(true)
    expect(db.invoice.updateMany).not.toHaveBeenCalled()
    expect(sendInvoice).not.toHaveBeenCalled()
  })

  it('lets only one of two simultaneous clicks send it', async () => {
    db.invoice.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    const [first, second] = await Promise.all([service.send('Bearer x', ID, 't1'), service.send('Bearer x', ID, 't1')])
    expect(sendInvoice).toHaveBeenCalledTimes(1)
    expect([first.alreadySent, second.alreadySent].sort()).toEqual([false, true])
  })

  it('releases the claim when the email is not accepted, so the merchant can retry', async () => {
    sendInvoice.mockRejectedValue(new Error('rate limited'))
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(service.send('Bearer x', ID, 't1')).rejects.toBeInstanceOf(BadGatewayException)
    const releases = db.invoice.updateMany.mock.calls.slice(1).map(([args]) => args)
    expect(releases[0]).toEqual({ where: expect.objectContaining({ id: ID, status: 'sent' }), data: { sentAt: null, status: 'draft' } })
    expect(releases[1]).toEqual({ where: expect.objectContaining({ id: ID }), data: { sentAt: null } })
    expect(record).not.toHaveBeenCalled()
  })
})

describe('invoice tax and discount are percentages', () => {
  const items = [{ description: 'Shea butter', quantity: 3, unitPrice: 150 }, { description: 'Soap', quantity: 1, unitPrice: 50 }]

  it('takes the discount off the subtotal, then charges tax on what remains', () => {
    // 500 subtotal, 10% off = 50, tax 15% of 450 = 67.50, total 517.50
    expect(invoiceTotals(items, 15, 10)).toEqual({ subtotal: 500, discount: 50, tax: 67.5, total: 517.5 })
  })

  it('treats empty rates as 0% and rounds to the cent', () => {
    expect(invoiceTotals(items, '', undefined)).toEqual({ subtotal: 500, discount: 0, tax: 0, total: 500 })
    expect(invoiceTotals([{ description: 'x', quantity: 1, unitPrice: 33.33 }], 12.5, 0)).toEqual({ subtotal: 33.33, discount: 0, tax: 4.17, total: 37.5 })
  })

  it('refuses rates outside 0 to 100', () => {
    expect(() => invoiceTotals(items, 101, 0)).toThrow('Tax must be a percentage between 0 and 100')
    expect(() => invoiceTotals(items, 0, -5)).toThrow('Discount must be a percentage between 0 and 100')
    expect(() => invoiceTotals(items, 'abc', 0)).toThrow()
  })
})

describe('transactional emails', () => {
  it('invoice: totals add up, user text is escaped, both links are present', () => {
    const email = invoiceEmail({
      customerName: 'Ama <b>', storeName: 'Adwoa & Co', invoiceNumber: 'INV-00001', currency: 'GHS',
      subtotal: 450, tax: 0, discount: 20, total: 430, status: 'sent', issuedAt: new Date('2026-12-12'), dueDate: new Date('2026-12-24'),
      items: [{ name: 'Shea butter', quantity: 3, unitPrice: 150, total: 450 }],
      viewUrl: 'https://commerce.seltra.co/api/v5/invoices/x/pdf', downloadUrl: 'https://commerce.seltra.co/api/v5/invoices/x/pdf?print=1',
    })
    expect(email.subject).toBe('Invoice INV-00001 from Adwoa & Co: GHS 430.00')
    expect(email.html).toContain('Ama &lt;b&gt;')
    expect(email.html).toContain('Adwoa &amp; Co')
    expect(email.html).toContain('3 × GHS 150.00')
    expect(email.html).toContain('−GHS 20.00')
    expect(email.html).toContain('Due 24 Dec 2026')
    expect(email.html).toContain('href="https://commerce.seltra.co/api/v5/invoices/x/pdf?print=1"')
    expect(email.html).not.toContain('localhost')
    expect(email.text).toContain('View invoice: https://commerce.seltra.co/api/v5/invoices/x/pdf')
  })

  it('receipt and merchant alert show delivery so the lines add up to the total paid', () => {
    const base = { to: 'a@b.co', storeName: 'Sell Handmade Shea', customerName: 'Ama', amount: '125.00', currency: 'GHS', reference: 'sf_1',
      items: [{ name: 'Baobab Body Oil', quantity: 1, price: '60.00' }, { name: 'Black Soap', quantity: 1, price: '35.00' }], deliveryFee: '30.00', paidAt: new Date('2026-12-14') }
    for (const email of [orderReceiptEmail(base), newOrderEmail({ ...base, dashboardUrl: 'https://commerce.seltra.co/dashboard?section=orders&store=t1', customerPhone: '+233 55 000 0000' })]) {
      expect(email.html).toContain('Delivery')
      expect(email.html).toContain('GHS 30.00')
      expect(email.html).toContain('GHS 125.00')
    }
    const alert = newOrderEmail({ ...base, dashboardUrl: 'https://commerce.seltra.co/dashboard?section=orders&store=t1', customerPhone: '+233 55 000 0000' })
    expect(alert.html).toContain('href="https://commerce.seltra.co/dashboard?section=orders&amp;store=t1"')
    expect(alert.html).toContain('Open order')
    expect(alert.html).toContain('href="tel:+233550000000"')
  })
})
