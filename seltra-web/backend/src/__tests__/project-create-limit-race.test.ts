import { BadRequestException, Logger } from '@nestjs/common'

// An in-memory tenant table and a transaction that, like pg_advisory_xact_lock, lets one owner's transactions run
// one at a time. Every awaited call yields, so concurrent requests really interleave outside the lock.
type Row = { id: string; ownerId: string; createdAt: Date; canonical: { initialPrompt?: string } }
const rows: Row[] = []
let plan = 'free'
let lockTail: Promise<unknown> = Promise.resolve()
const tick = () => new Promise((resolve) => setImmediate(resolve))

const tenantApi = {
  count: async ({ where }: { where: { ownerId: string } }) => { await tick(); return rows.filter((row) => row.ownerId === where.ownerId).length },
  findUnique: async () => { await tick(); return null },
  findFirst: async ({ where }: { where: { ownerId: string; createdAt: { gte: Date }; canonical: { equals: string } } }) => {
    await tick()
    return [...rows].reverse().find((row) => row.ownerId === where.ownerId && row.createdAt >= where.createdAt.gte && row.canonical.initialPrompt === where.canonical.equals) ?? null
  },
  create: async ({ data }: { data: Row }) => { await tick(); const row = { ...data, createdAt: new Date() }; rows.push(row); return row },
}

// The store count is one raw query (it leaves conversations out), so the fake answers it from the same table.
const countRaw = async (_strings: unknown, ownerId: string) => { await tick(); return [{ n: BigInt(rows.filter((row) => row.ownerId === ownerId).length) }] }

jest.mock('../db', () => ({
  prisma: {
    user: { findUnique: async () => ({ plan }) },
    deployment: { findFirst: async () => null },
    tenant: tenantApi,
    $queryRaw: (...args: [unknown, string]) => countRaw(...args),
    $transaction: (work: (tx: unknown) => Promise<unknown>) => {
      const run = lockTail.then(() => work({ tenant: tenantApi, $executeRaw: async () => 1, $queryRaw: (...args: [unknown, string]) => countRaw(...args) }))
      lockTail = run.catch(() => undefined)
      return run
    },
  },
}))

jest.mock('../auth/resolve-user', () => ({ resolveUserIdFromAuthorization: async () => 'owner-1' }))

import { StoreService } from '../store/store.service'

const service = () => new StoreService({} as never, {} as never, {} as never)

describe('project creation under the plan limit', () => {
  beforeEach(() => {
    rows.length = 0
    plan = 'free'
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  it('lets only one of two simultaneous new projects through on Free (1 of 1)', async () => {
    const results = await Promise.allSettled([
      service().createCoreWorkspace({ prompt: 'A bakery in Accra' }, 'Bearer x'),
      service().createCoreWorkspace({ prompt: 'A barber shop in Kumasi' }, 'Bearer x'),
    ])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const refused = results.find((result) => result.status === 'rejected') as PromiseRejectedResult
    expect(refused.reason).toBeInstanceOf(BadRequestException)
    expect(rows).toHaveLength(1)
  })

  it('never passes 3 of 3 on Pro, however many requests race', async () => {
    plan = 'pro'
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, index) => service().createCoreWorkspace({ prompt: `Project ${index}` }, 'Bearer x')),
    )
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(3)
    expect(rows).toHaveLength(3)
  })

  it('returns the same project for a double click instead of making two', async () => {
    plan = 'pro'
    const [first, second] = await Promise.all([
      service().createCoreWorkspace({ prompt: 'A bakery in Accra' }, 'Bearer x'),
      service().createCoreWorkspace({ prompt: 'A bakery in Accra' }, 'Bearer x'),
    ])
    expect(second.id).toBe(first.id)
    expect(rows).toHaveLength(1)
  })

  it('refuses immediately when the account is already at its limit', async () => {
    rows.push({ id: 'existing', ownerId: 'owner-1', createdAt: new Date(0), canonical: {} })
    await expect(service().createCoreWorkspace({ prompt: 'Another one' }, 'Bearer x')).rejects.toThrow('Free tier allows 1 store')
    expect(rows).toHaveLength(1)
  })
})
