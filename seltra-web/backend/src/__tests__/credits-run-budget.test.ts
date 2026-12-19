const ledger = new Map<string, Record<string, any>>()
const account = { userId: 'user-1', balance: 1000, lifetimeUsed: 0 }
// A ledger filter on `kind` is either one kind or `{ in: [...] }`.
const kindMatches = (kind: string, filter: any) => (filter && typeof filter === 'object' && Array.isArray(filter.in) ? filter.in.includes(kind) : kind === filter)

const transactionClient = {
  userCredit: {
    updateMany: jest.fn(async ({ where, data }: any) => {
      if (account.balance < where.balance.gte) return { count: 0 }
      account.balance -= data.balance.decrement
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
    findFirst: jest.fn(async ({ where }: any) => [...ledger.values()].find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) ?? null),
    findMany: jest.fn(async ({ where }: any) => [...ledger.values()].filter((row) => kindMatches(row.kind, where.kind) && (where.userId === undefined || row.userId === where.userId) && where.OR.some((clause: any) => row.createdAt < clause.createdAt.lt && (!('projectId' in clause) || row.projectId === clause.projectId)))),
    aggregate: jest.fn(async ({ where }: any) => ({ _sum: { delta: [...ledger.values()].filter((row) => kindMatches(row.kind, where.kind) && row.userId === where.userId).reduce((sum, row) => sum + row.delta, 0) || null } })),
    create: jest.fn(async ({ data }: any) => {
      if (ledger.has(data.id)) throw Object.assign(new Error('duplicate key'), { code: 'P2002' })
      ledger.set(data.id, { createdAt: new Date(), ...data })
      return data
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const current = ledger.get(where.id)
      if (!current || !kindMatches(current.kind, where.kind)) return { count: 0 }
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

const id = 'f4f87309-cadc-41d9-b123-123456789abc'
const base = { reservationId: id, userId: 'user-1', projectId: 'tenant-1', runId: 'run-1' }

describe('run credit budget', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ledger.clear()
    account.balance = 1000
    account.lifetimeUsed = 0
    process.env.CREDITS_MIN_CHARGE_PER_CALL = '1'
    for (const role of ['REASONING', 'DEFAULT', 'FAST', 'VISION', 'IMAGE']) process.env[`CREDIT_WEIGHT_${role}`] = '1'
    process.env.CACHED_INPUT_CREDIT_RATE = '0.1'
    // Keep the original hold tests independent of the run-start minimums (tested separately below).
    process.env.SELTRA_UNITS_PER_CREDIT = '200'
    process.env.FIRST_BUILD_MIN_CREDITS = '0.1'
    process.env.RUN_MIN_CREDITS = '0.1'
  })

  it('holds one budget up front and refunds what the run did not use', async () => {
    const credits = new CreditsService()
    const held = await credits.reserveRunBudget({ ...base, requestedCredits: 400 })
    expect(held).toMatchObject({ held: 400, balance: 600 })
    expect(held.rates.weights.default).toBe(1)
    const settled = await credits.settleRunBudget({ ...base, items: [{ role: 'default', calls: 3, tokensIn: 20_000, tokensOut: 5_000 }] })
    expect(settled).toMatchObject({ charged: 25, balance: 975 })
    expect(account.lifetimeUsed).toBe(25)
    expect(ledger.get(id)).toMatchObject({ kind: 'usage', delta: -25, tokensIn: 20_000, tokensOut: 5_000 })
  })

  it('bills cached input at the cached rate and never below one credit per call', async () => {
    const credits = new CreditsService()
    await credits.reserveRunBudget({ ...base, requestedCredits: 100 })
    const settled = await credits.settleRunBudget({ ...base, items: [{ role: 'fast', calls: 5, tokensIn: 1000, tokensOut: 0, cachedTokensIn: 1000 }] })
    expect(settled.charged).toBe(5)
  })

  it('never holds more than the balance and refuses to start below the minimum hold', async () => {
    const credits = new CreditsService()
    account.balance = 50
    expect(await credits.reserveRunBudget({ ...base, requestedCredits: 400 })).toMatchObject({ held: 50, balance: 0 })
    ledger.clear()
    account.balance = 5
    await expect(credits.reserveRunBudget({ ...base, requestedCredits: 400 })).rejects.toMatchObject({ status: 402 })
  })

  it('charges an overrun only up to the remaining balance and records the shortfall', async () => {
    const credits = new CreditsService()
    account.balance = 120
    await credits.reserveRunBudget({ ...base, requestedCredits: 100 })
    const settled = await credits.settleRunBudget({ ...base, items: [{ role: 'default', calls: 10, tokensIn: 100_000, tokensOut: 40_000 }] })
    expect(settled).toMatchObject({ charged: 120, balance: 0, shortfall: 20 })
  })

  it('is idempotent for both reserve and settle', async () => {
    const credits = new CreditsService()
    await credits.reserveRunBudget({ ...base, requestedCredits: 400 })
    expect(await credits.reserveRunBudget({ ...base, requestedCredits: 400 })).toMatchObject({ held: 400 })
    expect(account.balance).toBe(600)
    const items = [{ role: 'default' as const, calls: 1, tokensIn: 1000, tokensOut: 1000 }]
    await credits.settleRunBudget({ ...base, items })
    const balanceAfter = account.balance
    expect(await credits.settleRunBudget({ ...base, items })).toMatchObject({ idempotent: true })
    expect(account.balance).toBe(balanceAfter)
  })

  it('rejects another user and malformed usage', async () => {
    const credits = new CreditsService()
    await credits.reserveRunBudget({ ...base, requestedCredits: 100 })
    await expect(credits.settleRunBudget({ ...base, userId: 'user-2', items: [] })).rejects.toMatchObject({ status: 404 })
    await expect(credits.settleRunBudget({ ...base, items: [{ role: 'default', calls: 1, tokensIn: 10, tokensOut: 0, cachedTokensIn: 99 }] })).rejects.toMatchObject({ status: 400 })
  })

  it('still settles a build whose project was deleted while it ran, and returns the unused credits', async () => {
    const credits = new CreditsService()
    await credits.reserveRunBudget({ ...base, requestedCredits: 400 })
    expect(account.balance).toBe(600)
    // Deleting the project clears the ledger row's project link.
    ledger.get(id)!.projectId = null
    // Without the flag the settlement is refused, as for any other mismatch.
    await expect(credits.settleRunBudget({ ...base, items: [] })).rejects.toMatchObject({ status: 404 })
    const settled = await credits.settleRunBudget({ ...base, projectDeleted: true, items: [{ role: 'default', calls: 1, tokensIn: 1000, tokensOut: 1000 }] })
    expect(settled).toMatchObject({ recorded: true })
    expect(account.balance).toBeGreaterThan(990)
    expect(ledger.get(id)).toMatchObject({ kind: 'usage' })
    // Another user cannot settle it, deleted project or not.
    await credits.reserveRunBudget({ ...base, reservationId: 'b4f87309-cadc-41d9-b123-123456789abc', runId: 'run-2', requestedCredits: 100 })
    ledger.get('b4f87309-cadc-41d9-b123-123456789abc')!.projectId = null
    await expect(credits.settleRunBudget({ ...base, reservationId: 'b4f87309-cadc-41d9-b123-123456789abc', userId: 'user-2', projectDeleted: true, items: [] })).rejects.toMatchObject({ status: 404 })
  })

  it('releases a hold left by a deleted project after a few minutes, not after the long safety window', async () => {
    const credits = new CreditsService()
    await credits.reserveRunBudget({ ...base, requestedCredits: 300 })
    ledger.get(id)!.projectId = null
    ledger.get(id)!.createdAt = new Date(Date.now() - 60_000)
    await credits.releaseStaleHolds('user-1')
    expect(ledger.get(id)).toMatchObject({ kind: 'core_run_budget' })
    expect(account.balance).toBe(700)
    ledger.get(id)!.createdAt = new Date(Date.now() - 5 * 60_000)
    await credits.releaseStaleHolds('user-1')
    expect(ledger.get(id)).toMatchObject({ kind: 'usage_reservation_released' })
    expect(account.balance).toBe(1000)
  })

  it('does not release a live project hold early', async () => {
    const credits = new CreditsService()
    await credits.reserveRunBudget({ ...base, requestedCredits: 300 })
    ledger.get(id)!.createdAt = new Date(Date.now() - 10 * 60_000)
    await credits.releaseStaleHolds('user-1')
    expect(ledger.get(id)).toMatchObject({ kind: 'core_run_budget' })
    expect(account.balance).toBe(700)
  })

  it('releases a hold that a dead gateway never settled', async () => {
    const credits = new CreditsService()
    await credits.reserveRunBudget({ ...base, requestedCredits: 300 })
    ledger.get(id)!.createdAt = new Date(Date.now() - 2 * 60 * 60_000)
    expect(account.balance).toBe(700)
    await credits.reserveRunBudget({ ...base, reservationId: 'a4f87309-cadc-41d9-b123-123456789abc', requestedCredits: 100 })
    expect(ledger.get(id)).toMatchObject({ kind: 'usage_reservation_released' })
    expect(account.balance).toBe(900)
  })

  describe('run-start minimum (never start a build that cannot finish)', () => {
    beforeEach(() => {
      process.env.FIRST_BUILD_MIN_CREDITS = '4'
      process.env.RUN_MIN_CREDITS = '0.5'
    })

    it('refuses to start a first build below the first-build minimum, with a clear reason', async () => {
      const credits = new CreditsService()
      account.balance = 700
      await expect(credits.reserveRunBudget({ ...base, requestedCredits: 2500 })).rejects.toMatchObject({
        status: 402,
        message: expect.stringContaining('needs about 4 credits and you have 3.5'),
      })
      expect(account.balance).toBe(700)
    })

    it('starts a first build when the balance covers a complete build, leaving room for its images', async () => {
      const credits = new CreditsService()
      account.balance = 1000
      // A free day (5 credits): 16 images x 3 units + one 0.5-credit edit stay free.
      expect(await credits.reserveRunBudget({ ...base, requestedCredits: 2500 })).toMatchObject({ held: 852, balance: 148 })
    })

    it('keeps holding the full budget when the balance is large (Pro)', async () => {
      const credits = new CreditsService()
      account.balance = 17_000
      expect(await credits.reserveRunBudget({ ...base, requestedCredits: 2500 })).toMatchObject({ held: 2500, balance: 14_500 })
    })

    it('never takes the room out of what the build needs to start', async () => {
      const credits = new CreditsService()
      account.balance = 850
      expect(await credits.reserveRunBudget({ ...base, requestedCredits: 2500 })).toMatchObject({ held: 800, balance: 50 })
    })

    it('never shrinks a hold below one call of the gateway, so the run is not refused instead', async () => {
      const credits = new CreditsService()
      ledger.set('earlier', { id: 'earlier', userId: 'user-1', projectId: 'tenant-1', runId: 'run-0', kind: 'usage', delta: -300, createdAt: new Date() })
      account.balance = 350
      expect(await credits.reserveRunBudget({ ...base, requestedCredits: 2500 })).toMatchObject({ held: 300, balance: 50 })
      ledger.delete(id)
      account.balance = 200
      expect(await credits.reserveRunBudget({ ...base, runId: 'run-2', requestedCredits: 2500 })).toMatchObject({ held: 200, balance: 0 })
    })

    it('leaves enough for every image of a free first build to be reserved', async () => {
      const credits = new CreditsService()
      account.balance = 1000
      await credits.reserveRunBudget({ ...base, requestedCredits: 2500 })
      // The image endpoint reserves 3 units per image from what is left.
      let images = 0
      while (account.balance >= 3 && images < 16) { account.balance -= 3; images += 1 }
      expect(images).toBe(16)
    })

    it('only needs the edit minimum once the project has been built', async () => {
      const credits = new CreditsService()
      ledger.set('earlier', { id: 'earlier', userId: 'user-1', projectId: 'tenant-1', runId: 'run-0', kind: 'usage', delta: -300, createdAt: new Date() })
      account.balance = 150
      expect(await credits.reserveRunBudget({ ...base, requestedCredits: 2500 })).toMatchObject({ held: 150 })
      ledger.delete(id)
      account.balance = 90
      await expect(credits.reserveRunBudget({ ...base, runId: 'run-2', requestedCredits: 2500 })).rejects.toMatchObject({ status: 402, message: expect.stringContaining('This change needs at least 0.5 credits') })
    })

    it('says a change is still finishing, not "you have 0", while an earlier build holds the balance', async () => {
      const credits = new CreditsService()
      ledger.set('earlier', { id: 'earlier', userId: 'user-1', projectId: 'tenant-1', runId: 'run-0', kind: 'usage', delta: -300, createdAt: new Date() })
      account.balance = 350
      await credits.reserveRunBudget({ ...base, requestedCredits: 2500 })
      expect(account.balance).toBe(50)
      await expect(credits.reserveRunBudget({ ...base, reservationId: 'c4f87309-cadc-41d9-b123-123456789abc', runId: 'run-2', requestedCredits: 2500 })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('still finishing') })
    })

    it('lets a run that already started take a further hold with the small per-call minimum', async () => {
      const credits = new CreditsService()
      account.balance = 1000
      await credits.reserveRunBudget({ ...base, requestedCredits: 900 })
      expect(account.balance).toBe(148)
      expect(await credits.reserveRunBudget({ ...base, reservationId: 'b4f87309-cadc-41d9-b123-123456789abc', requestedCredits: 900 })).toMatchObject({ held: 148 })
    })

    it('says a change is still finishing when another run holds what a started run needs', async () => {
      const credits = new CreditsService()
      account.balance = 1000
      await credits.reserveRunBudget({ ...base, requestedCredits: 900 })
      ledger.set('other', { id: 'other', userId: 'user-1', projectId: 'tenant-2', runId: 'run-9', kind: 'core_run_budget', delta: -140, createdAt: new Date() })
      account.balance = 8
      await expect(credits.reserveRunBudget({ ...base, reservationId: 'd4f87309-cadc-41d9-b123-123456789abc', requestedCredits: 900 })).rejects.toMatchObject({ status: 409 })
    })
  })
})
