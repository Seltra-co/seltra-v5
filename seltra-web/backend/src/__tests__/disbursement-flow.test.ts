// A whole payout, from request to ledger debit, with the database, SMS and transfer replaced by stand-ins.
import { Prisma } from '@prisma/client'

const state = {
  balance: new Prisma.Decimal('333.90'),
  disbursement: null as any,
  transactions: [] as any[],
}

const tenant = {
  id: 'tenant-1', name: 'Test Store', ownerId: 'user-1', payoutMethod: 'mobile_money', payoutProvider: 'MTN', payoutProviderCode: '13',
  payoutAccount: '0240000000', payoutAccountName: 'TEST MERCHANT', owner: { email: 'merchant@example.test', name: 'Merchant', application: { phone: '0240000000' } },
}

jest.mock('../db', () => ({
  prisma: {
    tenant: { findUnique: async () => tenant, findFirst: async () => tenant },
    merchantLedger: {
      upsert: async () => ({ id: 'ledger-1', balance: state.balance, currency: 'GHS' }),
      findUnique: async () => ({ id: 'ledger-1', balance: state.balance }),
      update: async ({ data }: any) => { state.balance = state.balance.minus(data.balance.decrement); return {} },
    },
    ledgerTransaction: { create: async ({ data }: any) => { state.transactions.push(data); return data } },
    disbursement: {
      create: async ({ data }: any) => { state.disbursement = { id: 'disb-1', ...data }; return state.disbursement },
      delete: async () => { state.disbursement = null },
      findFirst: async () => ({ ...state.disbursement, tenant, ledger: { id: 'ledger-1' } }),
      update: async ({ data }: any) => Object.assign(state.disbursement, data),
      updateMany: async ({ where, data }: any) => {
        if (state.disbursement.status !== where.status) return { count: 0 }
        Object.assign(state.disbursement, data)
        return { count: 1 }
      },
    },
    order: { updateMany: async () => ({ count: 0 }) },
    $transaction: async (work: any) => Promise.all(work),
  },
}))

import { PaymentService } from '../payment/payment.service'

const messages: string[] = []
const moolre = {
  checkSmsBalance: jest.fn(async () => ({ success: true, balance: 10 })),
  sendSms: jest.fn(async ({ message }: { message: string }) => { messages.push(message); return { success: true } }),
  initiateTransfer: jest.fn(async (): Promise<any> => ({ success: true, transactionid: 'sandbox-1', raw: {} })),
}

const service = new PaymentService(
  {} as any,
  moolre as any,
  {} as any,
  { recordForTenant: async () => undefined } as any,
  {} as any,
  { sendMerchantReceipt: async () => undefined } as any,
)
jest.spyOn(service as any, 'resolveTenantId').mockResolvedValue('tenant-1')

const otpFrom = () => /OTP: (\d{6})/.exec(messages[messages.length - 1] === undefined ? '' : messages.find((m) => m.includes('OTP:'))!)![1]

beforeEach(() => {
  state.balance = new Prisma.Decimal('333.90')
  state.disbursement = null
  state.transactions = []
  messages.length = 0
  moolre.initiateTransfer.mockClear()
})

const request = () => service.requestDisbursement('Bearer x', 'tenant-1', '100.00')
const confirm = (otp: string) => service.confirmDisbursement('Bearer x', { tenantId: 'tenant-1', disbursementId: 'disb-1', otp })

describe('disbursement', () => {
  it('sends a code, pays once it is confirmed and debits the merchant ledger', async () => {
    await request()
    expect(state.balance.toFixed(2)).toBe('333.90')
    await confirm(otpFrom())
    expect(moolre.initiateTransfer).toHaveBeenCalledTimes(1)
    expect(state.balance.toFixed(2)).toBe('233.90')
    expect(state.transactions).toHaveLength(1)
    expect(state.transactions[0].type).toBe('debit')
    expect(state.disbursement.status).toBe('paid')
  })

  it('does not pay on a wrong code', async () => {
    await request()
    const wrong = otpFrom() === '000000' ? '111111' : '000000'
    await expect(confirm(wrong)).rejects.toThrow('Invalid disbursement OTP')
    expect(moolre.initiateTransfer).not.toHaveBeenCalled()
  })

  it('sends the money once when two confirms arrive together', async () => {
    await request()
    const otp = otpFrom()
    const results = await Promise.allSettled([confirm(otp), confirm(otp)])
    expect(moolre.initiateTransfer).toHaveBeenCalledTimes(1)
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(state.balance.toFixed(2)).toBe('233.90')
  })

  it('can be confirmed again after a failed transfer', async () => {
    await request()
    const otp = otpFrom()
    moolre.initiateTransfer.mockResolvedValueOnce({ success: false, error: 'Network busy' })
    await expect(confirm(otp)).rejects.toThrow('Network busy')
    expect(state.balance.toFixed(2)).toBe('333.90')
    await confirm(otp)
    expect(state.balance.toFixed(2)).toBe('233.90')
  })

  it('keeps GHS 50 in the balance', async () => {
    await expect(service.requestDisbursement('Bearer x', 'tenant-1', '300')).rejects.toThrow('At least GHS 50.00')
  })
})
