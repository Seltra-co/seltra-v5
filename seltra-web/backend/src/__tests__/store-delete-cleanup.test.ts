// Deleting a store must take everything public down: its address, its domain, and its card on the Businesses page.
const calls: string[] = []
const domainUpdates: unknown[] = []
const tenant = { id: 't1', ownerId: 'owner-1', slug: 'nkyea', coreWorkspaceKey: null }

const txApi = {
  projectFile: { findMany: async () => [], deleteMany: async () => ({}) },
  userNotification: { deleteMany: async () => ({}) }, paystackEvent: { deleteMany: async () => ({}) },
  projectAsset: { deleteMany: async () => ({}) }, projectSnapshot: { deleteMany: async () => ({}) },
  run: { deleteMany: async () => ({}) }, creditLedger: { updateMany: async () => ({}) }, userCreditLedger: { updateMany: async () => ({}) },
  tenant: { delete: async () => { calls.push('tenant.delete'); return {} } },
  $executeRaw: async () => 1,
}

jest.mock('../db', () => ({
  prisma: {
    tenant: { findUnique: async () => tenant },
    tenantApp: { findMany: async () => [] },
    deployment: { findMany: async () => [], findFirst: async () => null },
    domain: {
      findMany: async () => [{ id: 'd1' }],
      update: async (args: unknown) => { calls.push('domain.update'); domainUpdates.push(args); return {} },
    },
    workspaceCleanup: { deleteMany: async () => ({}) },
    $transaction: (work: (tx: unknown) => Promise<unknown>) => work(txApi),
  },
}))
jest.mock('../auth/resolve-user', () => ({ resolveUserIdFromAuthorization: async () => 'owner-1' }))
jest.mock('../billing/domain-connector', () => ({
  routesStore: () => null,
  disconnectHostnames: async () => { calls.push('domain.disconnect') },
}))
jest.mock('../showcase/showcase-refresh', () => ({ requestShowcaseRefresh: (reason: string) => { calls.push(`showcase.refresh:${reason}`) } }))

import { StoreService } from '../store/store.service'

describe('deleting a store', () => {
  it('detaches its domain and tells the Businesses page, after the store is gone', async () => {
    calls.length = 0
    await new StoreService({} as never, {} as never, {} as never).delete('t1', 'Bearer x')
    expect(calls).toEqual(['domain.disconnect', 'domain.update', 'tenant.delete', 'showcase.refresh:store deleted'])
    expect(domainUpdates[0]).toMatchObject({ where: { id: 'd1' }, data: { tenantId: null, connection: 'not_connected' } })
  })
})
