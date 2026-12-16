const ledgerRows: Array<Record<string, any>> = []
let account: Record<string, any> | null = null

const tx = {
  userCredit: {
    findUnique: jest.fn(async () => (account ? { ...account } : null)),
    create: jest.fn(async ({ data }: any) => {
      account = { windowStartedAt: new Date(), lifetimeUsed: 0, ...data }
      return { ...account }
    }),
    upsert: jest.fn(async ({ create, update }: any) => {
      if (!account) {
        account = { windowStartedAt: new Date(), lifetimeUsed: 0, ...create }
        return { ...account }
      }
      const next: Record<string, any> = { ...account }
      for (const [key, value] of Object.entries(update)) {
        next[key] = value && typeof value === 'object' && 'increment' in (value as any) ? next[key] + (value as any).increment : value
      }
      account = next
      return { ...account }
    }),
  },
  userCreditLedger: {
    create: jest.fn(async ({ data }: any) => {
      ledgerRows.push({ createdAt: new Date(), ...data })
      return data
    }),
    findMany: jest.fn(async ({ where }: any) =>
      ledgerRows.filter((row) => row.userId === where.userId && where.kind.in.includes(row.kind) && row.createdAt >= where.createdAt.gte),
    ),
    aggregate: jest.fn(async ({ where }: any) => ({
      _sum: { delta: ledgerRows.filter((row) => row.userId === where.userId && (where.kind.in ? where.kind.in.includes(row.kind) : row.kind === where.kind) && row.createdAt >= where.createdAt.gte).reduce((sum, row) => sum + row.delta, 0) || null },
    })),
  },
}
const mockPrisma = { ...tx, $transaction: jest.fn(async (operation: any) => operation(tx)) }

jest.mock('../db', () => ({ prisma: mockPrisma }))
jest.mock('../credits/workspace_credit_mirror', () => ({ mirrorWorkspaceCredit: jest.fn() }))

import { CreditsService } from '../credits/credits.service'
import { creditPolicyForPlan, creditSummary, isCreditWindowExpired, nextUtcCreditReset, toUserCredits } from '../common/credit-plan'

describe('credit policy', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ledgerRows.length = 0
    account = null
    for (const key of ['SELTRA_UNITS_PER_CREDIT', 'FREE_DAILY_CREDITS', 'FREE_MONTHLY_CREDIT_CAP', 'PRO_MONTHLY_CREDITS']) delete process.env[key]
  })

  it('keeps the advertised Free offer: 5 credits a day, capped monthly', () => {
    expect(creditPolicyForPlan('free')).toEqual({ plan: 'free', period: 'day', allowance: 1000, monthlyCapUnits: 6000 })
    expect(toUserCredits(1000)).toBe(5)
    expect(toUserCredits(617)).toBe(3.1)
  })

  it('gives Pro one monthly pool shared by all projects', () => {
    expect(creditPolicyForPlan('premium')).toEqual({ plan: 'premium', period: 'month', allowance: 20_000 })
  })

  it('resets daily at 00:00 UTC for Free and monthly for Pro', () => {
    const now = new Date('2026-12-05T10:00:00Z')
    expect(isCreditWindowExpired(new Date('2026-12-04T23:59:59Z'), now, 'day')).toBe(true)
    expect(isCreditWindowExpired(new Date('2026-12-05T00:00:01Z'), now, 'day')).toBe(false)
    expect(isCreditWindowExpired(new Date('2026-12-01T00:00:00Z'), now, 'month')).toBe(false)
    expect(isCreditWindowExpired(new Date('2026-11-30T23:00:00Z'), now, 'month')).toBe(true)
    expect(nextUtcCreditReset(now, 'day').toISOString()).toBe('2026-12-06T00:00:00.000Z')
    expect(nextUtcCreditReset(now, 'month').toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })

  it('moves an account on the old token allowance to the merchant-credit scale at once', async () => {
    account = { userId: 'u1', balance: 18_000, windowAllowance: 20_000, plan: 'free', windowStartedAt: new Date(), lifetimeGranted: 20_000, lifetimeUsed: 2_000 }
    const snapshot = await new CreditsService().getAccountSnapshot('u1', 'free')
    expect(snapshot).toMatchObject({ balance: 1000, windowAllowance: 1000 })
    expect(ledgerRows.at(-1)?.meta).toMatchObject({ reason: 'plan_allowance_changed', granted: 1000, plan: 'free' })
  })

  it('stops daily grants once the Free monthly cap is reached, and never goes over it', async () => {
    const today = new Date()
    for (let i = 0; i < 5; i += 1) ledgerRows.push({ userId: 'u1', kind: 'reset', createdAt: today, meta: { granted: 1000, plan: 'free' } })
    ledgerRows.push({ userId: 'u1', kind: 'reset', createdAt: today, meta: { granted: 600, plan: 'free' } })
    // 5,600 of the 6,000-unit cap granted: the next day may only grant 400.
    account = { userId: 'u1', balance: 0, windowAllowance: 1000, plan: 'free', windowStartedAt: new Date(Date.now() - 2 * 86_400_000), lifetimeGranted: 5_600, lifetimeUsed: 5_600 }
    const next = await new CreditsService().getAccountSnapshot('u1', 'free')
    expect(next).toMatchObject({ balance: 400, windowAllowance: 400 })
    account!.windowStartedAt = new Date(Date.now() - 2 * 86_400_000)
    const after = await new CreditsService().getAccountSnapshot('u1', 'free')
    expect(after).toMatchObject({ balance: 0 })
  })

  it('ignores Pro grants when counting the Free monthly cap', async () => {
    ledgerRows.push({ userId: 'u1', kind: 'reset', createdAt: new Date(), meta: { granted: 20_000, plan: 'premium' } })
    expect(await new CreditsService().monthGrantedUnits('u1')).toBe(0)
  })

  it('grants the full Pro pool on upgrade', async () => {
    account = { userId: 'u1', balance: 300, windowAllowance: 1000, plan: 'free', windowStartedAt: new Date(), lifetimeGranted: 1000, lifetimeUsed: 700 }
    const pro = await new CreditsService().getAccountSnapshot('u1', 'premium')
    expect(pro).toMatchObject({ balance: 20_000, plan: 'premium' })
  })

  it('reports merchant credits with one decimal, the monthly cap and build estimates', () => {
    const summary = creditSummary({ balance: 650, windowAllowance: 1000, plan: 'free' }, 3000)
    expect(summary).toMatchObject({ used: 1.8, limit: 5, balance: 3.3, period: 'day', monthlyCap: 30, monthlyRemaining: 15, estimates: { firstBuild: 4, edit: 0.5 } })
  })

  it('reports what was really spent when a top-up lifted the balance above the daily allowance', () => {
    // 5-credit day, 0.8 spent, then a 5-credit top-up: the balance (9.2) is above the allowance, but "used" is 0.8.
    expect(creditSummary({ balance: 1840, windowAllowance: 1000, plan: 'free' }, 3000, 160)).toMatchObject({ used: 0.8, limit: 5, balance: 9.2 })
    expect(creditSummary({ balance: 1840, windowAllowance: 1000, plan: 'free' }, 3000)).toMatchObject({ used: 0 })
    // A build in progress: what is set aside is reported on its own, so the merchant is not shown it as gone.
    expect(creditSummary({ balance: 140, windowAllowance: 1000, plan: 'free' }, 3000, 0, 860)).toMatchObject({ used: 0, balance: 0.7, held: 4.3 })
  })

  it('counts only usage since a reset made during the day, so the fresh allowance shows as unused', async () => {
    const service = new CreditsService()
    const now = new Date('2026-12-15T12:00:00Z')
    ledgerRows.push({ userId: 'u1', kind: 'usage', delta: -243, createdAt: new Date('2026-12-15T09:00:00Z') })
    ledgerRows.push({ userId: 'u1', kind: 'usage', delta: -40, createdAt: new Date('2026-12-15T11:30:00Z') })
    expect(await service.periodUsedUnits('u1', 'day', now)).toBe(283)
    expect(await service.periodUsedUnits('u1', 'day', now, new Date('2026-12-15T04:30:00Z'))).toBe(283)
    expect(await service.periodUsedUnits('u1', 'day', now, new Date('2026-12-15T11:00:00Z'))).toBe(40)
    // A window that began before today, or a clock skewed into the future, falls back to the start of the day.
    expect(await service.periodUsedUnits('u1', 'day', now, new Date('2026-12-14T23:00:00Z'))).toBe(283)
    expect(await service.periodUsedUnits('u1', 'day', now, new Date('2026-12-15T13:00:00Z'))).toBe(283)
    // Images are spent credits too: what was reserved, less what was given back.
    ledgerRows.push({ userId: 'u1', kind: 'seltra_engine_reserve', delta: -6, createdAt: new Date('2026-12-15T11:40:00Z') })
    ledgerRows.push({ userId: 'u1', kind: 'seltra_engine_release', delta: 3, createdAt: new Date('2026-12-15T11:41:00Z') })
    expect(await service.periodUsedUnits('u1', 'day', now)).toBe(286)
  })
})
