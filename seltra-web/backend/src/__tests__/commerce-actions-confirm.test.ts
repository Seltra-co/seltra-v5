process.env.JWT_SECRET = 'test-secret'

const findFirst = jest.fn()
jest.mock('../db', () => ({ prisma: { tenant: { findFirst: (...args: unknown[]) => findFirst(...args) } } }))

import { CommerceActionsService } from '../agent/commerce-actions.service'
import { idempotentUuid, signProposal, type InvoiceProposal, type MessageProposal } from '../agent/commerce-actions'

const invoiceProposal: InvoiceProposal = { type: 'send_invoice', tenantId: 't1', storeName: 'Leather Co', customerName: 'Ama', customerEmail: 'ama@example.com', currency: 'GHS', items: [{ description: 'Tote', quantity: 2, unitPrice: 450 }], total: 900 }
const messageProposal: MessageProposal = { type: 'message_customers', tenantId: 't1', storeName: 'Leather Co', channels: ['email', 'sms'], subject: 'Leather Co: Black Friday', message: 'Everything is 20% off', recipients: { email: 12, sms: 7 } }

function build() {
  const invoices = { create: jest.fn(async () => ({ id: 'inv-1', number: 'INV-00001' })), send: jest.fn(async () => ({ number: 'INV-00001', alreadySent: false })) }
  const marketing = { send: jest.fn(async (_auth: unknown, body: { channel: string }) => ({ success: true, channel: body.channel, audience: 'bulk', recipientCount: 5, sent: 5, failed: 0 })) }
  const service = new CommerceActionsService(invoices as never, marketing as never)
  return { service, invoices, marketing }
}

beforeEach(() => { findFirst.mockReset(); findFirst.mockResolvedValue({ id: 't1' }) })

describe('confirming an invoice', () => {
  it('creates it under an id derived from the proposal, then sends it', async () => {
    const { service, invoices } = build()
    const { token, id } = signProposal(invoiceProposal, 'user-1')
    const result = await service.confirm('Bearer x', 'user-1', token)
    expect(result.reply).toContain('INV-00001')
    expect(result.reply).toContain('ama@example.com')
    expect(invoices.create).toHaveBeenCalledWith('Bearer x', expect.objectContaining({ tenantId: 't1', customerEmail: 'ama@example.com' }), { id: idempotentUuid(id, 'invoice') })
    expect(invoices.send).toHaveBeenCalledTimes(1)
  })

  it('a second confirm of the same card does not email the customer again', async () => {
    const { service, invoices } = build()
    invoices.send.mockResolvedValueOnce({ number: 'INV-00001', alreadySent: false }).mockResolvedValueOnce({ number: 'INV-00001', alreadySent: true })
    const { token } = signProposal(invoiceProposal, 'user-1')
    await service.confirm('Bearer x', 'user-1', token)
    const second = await service.confirm('Bearer x', 'user-1', token)
    expect(second.alreadyDone).toBe(true)
    expect(second.reply).toContain('already sent')
    // Both calls used the same invoice id, so the database holds one invoice.
    const ids = invoices.create.mock.calls.map((call) => (call as unknown[])[2])
    expect(ids[0]).toEqual(ids[1])
  })

  it('two taps at the same moment run once', async () => {
    const { service, invoices } = build()
    let release: () => void = () => undefined
    invoices.send.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ number: 'INV-00001', alreadySent: false }) }))
    const { token } = signProposal(invoiceProposal, 'user-1')
    const first = service.confirm('Bearer x', 'user-1', token)
    await new Promise((resolve) => setTimeout(resolve, 10))
    await expect(service.confirm('Bearer x', 'user-1', token)).rejects.toMatchObject({ status: 409 })
    release()
    await first
    expect(invoices.send).toHaveBeenCalledTimes(1)
  })
})

describe('confirming a customer message', () => {
  it('sends each channel once under its own derived id', async () => {
    const { service, marketing } = build()
    const { token, id } = signProposal(messageProposal, 'user-1')
    const result = await service.confirm('Bearer x', 'user-1', token)
    expect(marketing.send).toHaveBeenCalledTimes(2)
    expect(marketing.send).toHaveBeenCalledWith('Bearer x', expect.objectContaining({ channel: 'email', audience: 'bulk', subject: 'Leather Co: Black Friday' }), { messageId: idempotentUuid(id, 'message:email') })
    expect(marketing.send).toHaveBeenCalledWith('Bearer x', expect.objectContaining({ channel: 'sms', audience: 'bulk' }), { messageId: idempotentUuid(id, 'message:sms') })
    expect(result.reply).toContain('Email: 5 of 5 delivered')
    expect(result.reply).toContain('SMS: 5 of 5 delivered')
  })

  it('reports a repeat as already sent', async () => {
    const { service, marketing } = build()
    marketing.send.mockResolvedValue({ success: true, alreadySent: true, channel: 'email', audience: 'bulk', recipientCount: 5, sent: 5, failed: 0 } as never)
    const { token } = signProposal({ ...messageProposal, channels: ['email'] }, 'user-1')
    const result = await service.confirm('Bearer x', 'user-1', token)
    expect(result.alreadyDone).toBe(true)
    expect(result.reply).toContain('already sent')
  })
})

describe('refusals', () => {
  it('a token issued to another merchant does nothing', async () => {
    const { service, invoices, marketing } = build()
    const { token } = signProposal(invoiceProposal, 'user-1')
    await expect(service.confirm('Bearer x', 'user-2', token)).rejects.toThrow(/expired/)
    expect(invoices.create).not.toHaveBeenCalled()
    expect(marketing.send).not.toHaveBeenCalled()
  })

  it('a made-up token does nothing', async () => {
    const { service, invoices } = build()
    await expect(service.confirm('Bearer x', 'user-1', 'abc.def')).rejects.toThrow(/expired/)
    await expect(service.confirm('Bearer x', 'user-1', undefined)).rejects.toThrow(/expired/)
    expect(invoices.create).not.toHaveBeenCalled()
  })

  it('a store the merchant no longer owns does nothing', async () => {
    findFirst.mockResolvedValue(null)
    const { service, invoices } = build()
    const { token } = signProposal(invoiceProposal, 'user-1')
    await expect(service.confirm('Bearer x', 'user-1', token)).rejects.toThrow(/no longer in your account/)
    expect(invoices.create).not.toHaveBeenCalled()
  })

  it('lets the merchant try again after a failure', async () => {
    const { service, invoices } = build()
    invoices.send.mockRejectedValueOnce(new Error('The invoice email could not be sent.'))
    const { token } = signProposal(invoiceProposal, 'user-1')
    await expect(service.confirm('Bearer x', 'user-1', token)).rejects.toThrow()
    const retry = await service.confirm('Bearer x', 'user-1', token)
    expect(retry.reply).toContain('INV-00001')
  })
})
