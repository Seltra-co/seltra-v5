import { PlatformService } from '../internal-ops/services/platform.service'

const mockDb = { order: { findMany: jest.fn() }, tenant: { findMany: jest.fn() } }
jest.mock('../db', () => ({ get prisma() { return mockDb } }))

const service = () => new PlatformService({} as never)

describe('ops payments feed', () => {
  beforeEach(() => jest.clearAllMocks())

  it('sends provider, payment_ref and currency on each order, and no paystack_ref', async () => {
    mockDb.order.findMany.mockResolvedValue([{
      id: 'o1', tenantId: 't1', tenant: { id: 't1', name: 'Coleman', slug: 'coleman' }, customerName: 'Ama', customerEmail: 'a@b.co',
      totalAmount: 240, seltraFee: null, currency: 'GHS', status: 'pending', paymentRef: 'sf_abc', provider: 'moolre', createdAt: new Date('2026-12-17T10:00:00Z'),
    }, {
      id: 'o2', tenantId: 't1', tenant: { id: 't1', name: 'Coleman', slug: 'coleman' }, customerName: null, customerEmail: 'c@d.co',
      totalAmount: 10, seltraFee: null, currency: 'NGN', status: 'paid', paymentRef: 'seltra_x_1_ab', provider: null, createdAt: new Date('2026-12-16T10:00:00Z'),
    }])
    const rows = await service().orders(50)
    expect(rows[0]).toMatchObject({ provider: 'moolre', payment_ref: 'sf_abc', currency: 'GHS' })
    expect(rows[1]).toMatchObject({ provider: null, payment_ref: 'seltra_x_1_ab', currency: 'NGN' })
    expect(rows[0]).not.toHaveProperty('paystack_ref')
  })

  it('lists each store with the names of its providers and never their settings', async () => {
    mockDb.tenant.findMany.mockResolvedValue([
      { id: 't1', name: 'Coleman', slug: 'coleman', paymentProviders: [{ provider: 'moolre' }, { provider: 'visa' }] },
      { id: 't2', name: 'No Payments Yet', slug: 'none', paymentProviders: [] },
    ])
    const result = await service().paymentConnectors()
    expect(result).toEqual({ data: [{ tenantId: 't1', storeName: 'Coleman', slug: 'coleman', providers: ['moolre', 'visa'] }] })
    const query = mockDb.tenant.findMany.mock.calls[0][0]
    expect(JSON.stringify(query)).not.toContain('config')
  })
})
