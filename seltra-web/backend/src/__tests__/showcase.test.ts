jest.mock('../db', () => ({
  prisma: {
    tenantApp: { findMany: jest.fn() },
    domain: { findMany: jest.fn() },
  },
}))

import { prisma } from '../db'
import { ShowcaseService, showcaseAllowed, storeDisplayName } from '../showcase/showcase.service'

describe('showcase stores', () => {
  it('uses the app brand, and drops the dashboard working title suffix otherwise', () => {
    expect(storeDisplayName('Munchr', 'Bolt Food Clone Project')).toBe('Munchr')
    expect(storeDisplayName('App', 'Nkuto Naturals In Project')).toBe('Nkuto Naturals')
    expect(storeDisplayName(null, 'Kente Corner')).toBe('Kente Corner')
  })

  it('leaves out a store whose owner opted out', () => {
    expect(showcaseAllowed({ showcase: false })).toBe(false)
    expect(showcaseAllowed({ showcase: true })).toBe(true)
    expect(showcaseAllowed(null)).toBe(true)
  })

  it('keeps the seltra.co address and adds the connected custom domain beside it', async () => {
    const tenant = { id: 't1', name: 'Adwoa Shea Co', businessType: 'Skincare', heroSnapshotUrl: null, preferences: null }
    ;(prisma.tenantApp.findMany as jest.Mock).mockResolvedValue([
      { name: 'Adwoa Shea Co', publishedUrl: 'https://adwoa-shea-co.seltra.co/', heroSnapshotUrl: 'https://img/1.webp', blueprint: null, updatedAt: new Date('2026-12-01'), tenant },
      { name: 'Kofi Tech', publishedUrl: 'https://kofi-tech.seltra.co/', heroSnapshotUrl: 'https://img/2.webp', blueprint: null, updatedAt: new Date('2026-12-02'), tenant: { ...tenant, id: 't2', name: 'Kofi Tech' } },
    ])
    ;(prisma.domain.findMany as jest.Mock).mockResolvedValue([{ tenantId: 't1', hostname: 'shop.adwoashea.com' }])
    const stores = await new ShowcaseService().publishedStores()
    expect(stores[0]).toMatchObject({ url: 'https://adwoa-shea-co.seltra.co/', customDomain: 'shop.adwoashea.com' })
    expect(stores[1]).toMatchObject({ url: 'https://kofi-tech.seltra.co/', customDomain: null })
  })
})
