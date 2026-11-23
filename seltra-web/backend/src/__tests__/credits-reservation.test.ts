const ledger = new Map<string, Record<string, any>>()
const account = { userId: 'user-1', balance: 10, lifetimeUsed: 0 }

const transactionClient = {
  userCredit: {
    updateMany: jest.fn(async ({ where, data }: any) => {
      if (account.balance < where.balance.gte) return { count: 0 }
      account.balance -= data.balance.decrement
      if (data.lifetimeUsed?.increment) account.lifetimeUsed += data.lifetimeUsed.increment
      return { count: 1 }
    }),
    update: jest.fn(async ({ data }: any) => {
      if (data.balance?.increment) account.balance += data.balance.increment
      if (data.lifetimeUsed?.increment) account.lifetimeUsed += data.lifetimeUsed.increment
      return { ...account }
    }),
    findUniqueOrThrow: jest.fn(async () => ({ ...account })),
  },
  userCreditLedger: {
    findUnique: jest.fn(async ({ where }: any) => ledger.get(where.id) ?? null),
    create: jest.fn(async ({ data }: any) => {
      if (ledger.has(data.id)) throw Object.assign(new Error('duplicate key'), { code: 'P2002' })
      ledger.set(data.id, { ...data })
      return data
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const current = ledger.get(where.id)
      if (!current || current.kind !== where.kind) return { count: 0 }
      ledger.set(where.id, { ...current, ...data })
      return { count: 1 }
    }),
  },
}

const mockPrisma = {
  userCreditLedger: transactionClient.userCreditLedger,
  userCredit: transactionClient.userCredit,
  $transaction: jest.fn(async (operation: (tx: typeof transactionClient) => Promise<unknown>) => operation(transactionClient)),
}

jest.mock('../db', () => ({ prisma: mockPrisma }))
jest.mock('../credits/workspace_credit_mirror', () => ({ mirrorWorkspaceCredit: jest.fn() }))

import { CreditsService } from '../credits/credits.service'

describe('Core model usage credit reservations', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ledger.clear()
    account.balance = 10
    account.lifetimeUsed = 0
    process.env.CREDITS_MIN_CHARGE_PER_CALL = '1'
    process.env.CREDIT_WEIGHT_DEFAULT = '1'
  })

  it('reserves the maximum cost before execution and settles with an unused-credit refund', async () => {
    const credits = new CreditsService()
    const reservation = {
      reservationId: 'f4f87309-cadc-41d9-b123-123456789abc',
      userId: 'user-1',
      projectId: 'tenant-1',
      runId: 'run-1',
      role: 'default' as const,
      maxTokensIn: 1000,
      maxTokensOut: 2000,
    }

    await expect(credits.reserveCoreUsage(reservation)).resolves.toMatchObject({
      reservationId: reservation.reservationId,
      reservedCredits: 3,
      balance: 7,
    })
    expect(ledger.get(reservation.reservationId)).toMatchObject({
      kind: 'core_usage_reservation',
      delta: -3,
      meta: { state: 'reserved' },
    })
    expect(account.lifetimeUsed).toBe(0)

    await expect(credits.settleCoreUsage({
      reservationId: reservation.reservationId,
      userId: reservation.userId,
      projectId: reservation.projectId,
      role: reservation.role,
      tokensIn: 1000,
      tokensOut: 500,
      ok: true,
    })).resolves.toMatchObject({ recorded: true, balance: 8 })
    expect(ledger.get(reservation.reservationId)).toMatchObject({
      kind: 'usage',
      delta: -2,
      tokensIn: 1000,
      tokensOut: 500,
      meta: { state: 'settled', settledCredits: 2 },
    })
    expect(account.lifetimeUsed).toBe(2)
  })

  it('rejects a reservation when the account cannot cover the full request', async () => {
    account.balance = 2
    const credits = new CreditsService()

    await expect(credits.reserveCoreUsage({
      reservationId: 'f4f87309-cadc-41d9-b123-123456789abc',
      userId: 'user-1',
      projectId: 'tenant-1',
      runId: 'run-1',
      role: 'default',
      maxTokensIn: 1000,
      maxTokensOut: 2000,
    })).rejects.toMatchObject({ status: 402 })
    expect(account.balance).toBe(2)
    expect(ledger.size).toBe(0)
  })

  it('makes reserve and settlement retries idempotent', async () => {
    const credits = new CreditsService()
    const reservation = {
      reservationId: 'f4f87309-cadc-41d9-b123-123456789abc',
      userId: 'user-1',
      projectId: 'tenant-1',
      runId: 'run-1',
      role: 'default' as const,
      maxTokensIn: 1000,
      maxTokensOut: 1000,
    }
    await credits.reserveCoreUsage(reservation)
    await credits.reserveCoreUsage(reservation)
    expect(account.balance).toBe(8)

    const settlement = {
      reservationId: reservation.reservationId,
      userId: reservation.userId,
      projectId: reservation.projectId,
      role: reservation.role,
      tokensIn: 1000,
      tokensOut: 500,
      ok: true,
    }
    await credits.settleCoreUsage(settlement)
    await expect(credits.settleCoreUsage(settlement)).resolves.toMatchObject({ recorded: true, balance: 8 })
    expect(account.balance).toBe(8)
    expect(account.lifetimeUsed).toBe(2)
  })

  it('releases the complete reservation when the provider request fails', async () => {
    const credits = new CreditsService()
    const reservationId = 'f4f87309-cadc-41d9-b123-123456789abc'
    await credits.reserveCoreUsage({
      reservationId,
      userId: 'user-1',
      projectId: 'tenant-1',
      runId: 'run-1',
      role: 'default',
      maxTokensIn: 1000,
      maxTokensOut: 2000,
    })

    await credits.settleCoreUsage({
      reservationId,
      userId: 'user-1',
      projectId: 'tenant-1',
      role: 'default',
      tokensIn: 0,
      tokensOut: 0,
      ok: false,
    })
    expect(account.balance).toBe(10)
    expect(account.lifetimeUsed).toBe(0)
    expect(ledger.get(reservationId)).toMatchObject({ kind: 'usage_reservation_released', delta: 0 })
  })
})

describe('Cached input billing', () => {
  const reservation = {
    reservationId: 'a1b2c3d4-0000-4000-8000-000000000001',
    userId: 'user-1',
    projectId: 'tenant-1',
    runId: 'run-1',
    role: 'default' as const,
    maxTokensIn: 110_000,
    maxTokensOut: 4_000,
  }

  beforeEach(() => {
    jest.clearAllMocks()
    ledger.clear()
    account.balance = 1000
    account.lifetimeUsed = 0
    process.env.CREDITS_MIN_CHARGE_PER_CALL = '1'
    process.env.CREDIT_WEIGHT_DEFAULT = '1'
    delete process.env.CACHED_INPUT_CREDIT_RATE
  })

  async function settle(tokensIn: number, tokensOut: number, cachedTokensIn?: number, id = reservation.reservationId) {
    const credits = new CreditsService()
    await credits.reserveCoreUsage({ ...reservation, reservationId: id })
    await credits.settleCoreUsage({
      reservationId: id,
      userId: reservation.userId,
      projectId: reservation.projectId,
      role: reservation.role,
      tokensIn,
      tokensOut,
      ...(cachedTokensIn === undefined ? {} : { cachedTokensIn }),
      ok: true,
    })
    return ledger.get(id)!
  }

  it('charges cached input at the cached rate: a 105k-token step that is 95% cached costs about a tenth', async () => {
    // 105,000 in (99,750 cached) + 1,000 out: 5,250 + ceil(9,975) + 1,000 = 16,225 billable tokens -> 17 credits.
    const entry = await settle(105_000, 1_000, 99_750)
    expect(entry).toMatchObject({ kind: 'usage', delta: -17, tokensIn: 105_000, tokensOut: 1_000 })
    expect(entry.meta).toMatchObject({ settledCredits: 17, cachedTokensIn: 99_750, cachedInputCreditRate: 0.1 })
  })

  it('charges exactly as before when no cached count is reported', async () => {
    const entry = await settle(105_000, 1_000)
    expect(entry).toMatchObject({ kind: 'usage', delta: -106 })
  })

  it('never charges more than the uncached price, and a fully uncached request is unchanged', async () => {
    expect((await settle(20_000, 0, 0, 'a1b2c3d4-0000-4000-8000-000000000002')).delta).toBe(-20)
    expect((await settle(20_000, 0, 20_000, 'a1b2c3d4-0000-4000-8000-000000000003')).delta).toBe(-2)
  })

  it('honours CACHED_INPUT_CREDIT_RATE, and 1 restores full price', async () => {
    process.env.CACHED_INPUT_CREDIT_RATE = '1'
    expect((await settle(105_000, 1_000, 99_750, 'a1b2c3d4-0000-4000-8000-000000000004')).delta).toBe(-106)
    process.env.CACHED_INPUT_CREDIT_RATE = '0.5'
    expect((await settle(100_000, 0, 100_000, 'a1b2c3d4-0000-4000-8000-000000000005')).delta).toBe(-50)
    process.env.CACHED_INPUT_CREDIT_RATE = 'not-a-number'
    expect((await settle(100_000, 0, 100_000, 'a1b2c3d4-0000-4000-8000-000000000006')).delta).toBe(-10)
  })

  it('rejects a cached count larger than the input or not an integer', async () => {
    const credits = new CreditsService()
    await credits.reserveCoreUsage(reservation)
    const base = { reservationId: reservation.reservationId, userId: 'user-1', projectId: 'tenant-1', role: 'default' as const, tokensIn: 1000, tokensOut: 0, ok: true }
    await expect(credits.settleCoreUsage({ ...base, cachedTokensIn: 1001 })).rejects.toThrow('Invalid cached token count')
    await expect(credits.settleCoreUsage({ ...base, cachedTokensIn: -1 })).rejects.toThrow('Invalid cached token count')
    await expect(credits.settleCoreUsage({ ...base, cachedTokensIn: 1.5 })).rejects.toThrow('Invalid cached token count')
  })

  it('still releases the whole reservation when the request failed, whatever the cache count', async () => {
    const credits = new CreditsService()
    await credits.reserveCoreUsage(reservation)
    await credits.settleCoreUsage({ reservationId: reservation.reservationId, userId: 'user-1', projectId: 'tenant-1', role: 'default', tokensIn: 5000, tokensOut: 0, cachedTokensIn: 4000, ok: false })
    expect(ledger.get(reservation.reservationId)).toMatchObject({ kind: 'usage_reservation_released', delta: 0 })
    expect(account.balance).toBe(1000)
  })
})
