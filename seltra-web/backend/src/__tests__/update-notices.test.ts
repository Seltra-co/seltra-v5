const created = new Date('2026-12-10T12:00:00Z')
const notices = [
  { id: 'n1', kind: 'payments_moolre', createdAt: created, tenantAppId: 'app-1', tenantApp: { name: 'Kente', tenantId: 't1' } },
  { id: 'n2', kind: 'payments_moolre', createdAt: created, tenantAppId: 'app-2', tenantApp: { name: 'Shea', tenantId: 't2' } },
]
let deployments: Array<{ tenantAppId: string; liveAt: Date }> = []
const updateMany = jest.fn(async () => ({ count: 1 }))

jest.mock('../db', () => ({
  prisma: {
    appUpdateNotice: { findMany: async () => notices, updateMany: (...args: unknown[]) => updateMany(...(args as [])) },
    deployment: { findMany: async () => deployments },
  },
}))

import { NotificationsService } from '../notifications/notifications.service'

const jwt = { verifyAsync: async () => ({ sub: 'owner-1' }) }
const service = new NotificationsService(jwt as never)

describe('update notices', () => {
  beforeEach(() => { deployments = []; updateMany.mockClear() })

  it('shows the payments update with merchant wording until the store is published', async () => {
    const list = await service.updates('Bearer x')
    expect(list.map((n) => n.id)).toEqual(['n1', 'n2'])
    expect(list[0].title).toBe('Update: publish your store to activate payment access')
  })

  it('vanishes for an app that went live after the notice, not for one published before it', async () => {
    deployments = [
      { tenantAppId: 'app-1', liveAt: new Date('2026-12-10T12:30:00Z') },
      { tenantAppId: 'app-2', liveAt: new Date('2026-12-09T09:00:00Z') },
    ]
    expect((await service.updates('Bearer x')).map((n) => n.id)).toEqual(['n2'])
  })

  it('dismiss is scoped to the signed-in owner and only to open notices', async () => {
    await service.dismissUpdate('Bearer x', 'n1')
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'n1', dismissedAt: null, tenantApp: { tenant: { ownerId: 'owner-1' } } } }))
  })

  it('refuses without a token', async () => {
    await expect(service.updates(undefined)).rejects.toThrow('Missing bearer token')
  })
})
