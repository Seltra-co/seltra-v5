import { fetchSiteVisits, visitQueries } from '../store/site-visits'

describe('site visits', () => {
  it('builds queries scoped to one slug and a bounded number of days', () => {
    const queries = visitQueries('seltra_site_visits', 'bolt-food', 500)
    expect(queries.total).toContain("index1 = 'bolt-food'")
    expect(queries.total).toContain("INTERVAL '90' DAY")
    expect(queries.sources).toContain('GROUP BY name ORDER BY visits DESC LIMIT 10')
  })

  it('refuses a slug or dataset that could change the SQL', () => {
    expect(() => visitQueries('seltra_site_visits', "x' OR 1=1 --", 7)).toThrow()
    expect(() => visitQueries('seltra_site_visits; DROP', 'shop', 7)).toThrow()
  })

  it('is not configured, and makes no request, without an account and token', async () => {
    const fetcher = jest.fn()
    const result = await fetchSiteVisits({ slug: 'shop', days: 7, env: {}, fetcher: fetcher as unknown as typeof fetch })
    expect(result).toMatchObject({ configured: false, total: 0 })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('maps Analytics Engine rows into totals, daily counts and breakdowns', async () => {
    const fetcher = jest.fn(async (_url: unknown, init?: RequestInit) => {
      const sql = String(init?.body)
      const data = sql.includes('COUNT(DISTINCT blob6) AS visits FROM') && !sql.includes('GROUP BY')
        ? [{ visits: '12' }]
        : sql.includes('AS day')
          ? [{ day: '2026-11-23 00:00:00', visits: 5 }, { day: '2026-11-24 00:00:00', visits: 7 }]
          : sql.includes('blob3')
            ? [{ name: 'direct', visits: 9 }, { name: 'search', visits: 3 }]
            : sql.includes('blob2') ? [{ name: '/', visits: 12 }] : sql.includes('blob4') ? [{ name: 'GH', visits: 12 }] : [{ name: 'mobile', visits: 8 }, { name: 'desktop', visits: 4 }]
      return new Response(JSON.stringify({ data }), { status: 200 })
    })
    const result = await fetchSiteVisits({ slug: 'shop', days: 7, env: { CF_ACCOUNT_ID: 'acc', CF_ANALYTICS_TOKEN: 'token' }, fetcher: fetcher as unknown as typeof fetch })
    expect(result).toMatchObject({ configured: true, total: 12, days: 7 })
    expect(result.daily).toEqual([{ day: '2026-11-23', visits: 5 }, { day: '2026-11-24', visits: 7 }])
    expect(result.sources[0]).toEqual({ name: 'direct', visits: 9 })
    expect(result.devices.map((row) => row.name)).toEqual(['mobile', 'desktop'])
    expect(fetcher).toHaveBeenCalledTimes(6)
  })

  it('reports unavailable, not zero visits, when the analytics query fails', async () => {
    const fetcher = jest.fn(async () => new Response('no', { status: 403 }))
    const result = await fetchSiteVisits({ slug: 'shop', days: 7, env: { CF_ACCOUNT_ID: 'acc', CF_ANALYTICS_TOKEN: 'token' }, fetcher: fetcher as unknown as typeof fetch })
    expect(result).toMatchObject({ configured: true, unavailable: true, total: 0 })
  })
})
