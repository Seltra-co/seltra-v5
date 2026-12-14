import { seltraApiOrigin, seltraFrontendUrl } from '../common/public-urls'
import { liveMeta, merchantListenerCount, publishMerchantEvent, subscribeMerchantEvents } from '../notifications/merchant-live'
import { searchPreviewPhotos } from '../builder/stock-image'
import { confirmationPageUrl } from '../payment/payment.service'

const ENV_KEYS = ['NODE_ENV', 'SELTRA_FRONTEND_URL', 'FRONTEND_URL', 'SELTRA_BASE_URL', 'RENDER_EXTERNAL_URL'] as const

describe('public addresses for payment links', () => {
  const saved: Record<string, string | undefined> = {}
  beforeEach(() => { for (const key of ENV_KEYS) { saved[key] = process.env[key]; delete process.env[key] } })
  afterEach(() => { for (const key of ENV_KEYS) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key] } })

  it('uses SELTRA_FRONTEND_URL, which production sets, for the confirmation page', () => {
    process.env.NODE_ENV = 'production'
    process.env.SELTRA_FRONTEND_URL = 'https://commerce.seltra.co/'
    const url = new URL(confirmationPageUrl('sika', 'sf_abc', 'https://sika.seltra.co/checkout'))
    expect(url.origin).toBe('https://commerce.seltra.co')
    expect(url.pathname).toBe('/store/sika/order/success')
    expect(url.searchParams.get('reference')).toBe('sf_abc')
    expect(new URL(url.searchParams.get('return')!).searchParams.get('trxref')).toBe('sf_abc')
  })

  it('never sends a paying customer to localhost in production', () => {
    process.env.NODE_ENV = 'production'
    expect(seltraFrontendUrl()).toBe('https://commerce.seltra.co')
    process.env.FRONTEND_URL = 'http://localhost:3000'
    expect(seltraFrontendUrl()).toBe('https://commerce.seltra.co')
  })

  it('keeps localhost for local development', () => {
    expect(seltraFrontendUrl()).toBe('http://localhost:3000')
    expect(seltraApiOrigin()).toBe('http://localhost:3001')
  })

  it('takes the callback origin from Render when SELTRA_BASE_URL is not set', () => {
    process.env.NODE_ENV = 'production'
    process.env.RENDER_EXTERNAL_URL = 'https://api.example.onrender.com'
    expect(seltraApiOrigin()).toBe('https://api.example.onrender.com')
    process.env.SELTRA_BASE_URL = 'https://api.seltra.co/api/v5/'
    expect(seltraApiOrigin()).toBe('https://api.seltra.co')
  })
})

describe('merchant live events', () => {
  it('delivers an event only to the merchant it belongs to, and stops after unsubscribe', () => {
    const mine: string[] = []
    const theirs: string[] = []
    const stopMine = subscribeMerchantEvents('user-a', (event) => mine.push(event.type))
    const stopTheirs = subscribeMerchantEvents('user-b', (event) => theirs.push(event.type))
    publishMerchantEvent('user-a', { type: 'payment_received', tenantId: 't1' })
    publishMerchantEvent(null, { type: 'payment_received' })
    stopMine()
    publishMerchantEvent('user-a', { type: 'order_status_updated' })
    stopTheirs()
    expect(mine).toEqual(['payment_received'])
    expect(theirs).toEqual([])
    expect(merchantListenerCount('user-a')).toBe(0)
  })

  it('sends only small display fields', () => {
    expect(liveMeta({ orderId: 'o1', amount: '35.00', currency: 'GHS', customerEmail: 'a@b.c', items: [1] })).toEqual({ orderId: 'o1', amount: '35.00', currency: 'GHS' })
    expect(liveMeta(null)).toBeUndefined()
  })
})

describe('design-direction preview photos', () => {
  const reply = { results: [
    { urls: { raw: 'https://images.unsplash.com/photo-1?ixid=a' }, alt_description: 'kente cloth', color: '#a05030', user: { name: 'Ama', links: { html: 'https://unsplash.com/@ama' } } },
    { urls: { raw: 'https://evil.example.com/x.jpg' }, user: { name: 'Bad' } },
  ] }
  const saved = process.env.UNSPLASH_ACCESS_KEY
  afterEach(() => { process.env.UNSPLASH_ACCESS_KEY = saved })

  it('returns hotlinkable Unsplash URLs with credit, skipping other hosts, and caches the query', async () => {
    process.env.UNSPLASH_ACCESS_KEY = 'test-key'
    const fetcher = jest.fn(async () => ({ ok: true, json: async () => reply })) as unknown as typeof fetch
    const photos = await searchPreviewPhotos('Kente Loom!', 4, fetcher)
    expect(photos).toHaveLength(1)
    expect(new URL(photos[0].url).hostname).toBe('images.unsplash.com')
    expect(new URL(photos[0].url).searchParams.get('w')).toBe('1400')
    expect(photos[0]).toMatchObject({ alt: 'kente cloth', credit: 'Ama on Unsplash', creditUrl: 'https://unsplash.com/@ama', color: '#a05030' })
    const calls = (fetcher as unknown as jest.Mock).mock.calls.length
    await searchPreviewPhotos('kente loom', 1, fetcher)
    expect((fetcher as unknown as jest.Mock).mock.calls.length).toBe(calls)
  })

  it('widens a narrow mood until it finds photos, without an orientation filter', async () => {
    process.env.UNSPLASH_ACCESS_KEY = 'test-key'
    const urls: string[] = []
    const fetcher = jest.fn(async (url: string) => {
      urls.push(url)
      return { ok: true, json: async () => (url.includes('query=batik%20dye%20close') ? { results: [] } : reply) }
    }) as unknown as typeof fetch
    const photos = await searchPreviewPhotos('batik dye close up', 1, fetcher)
    expect(photos).toHaveLength(1)
    expect(urls.length).toBeGreaterThan(1)
    expect(urls.every((u) => !u.includes('orientation='))).toBe(true)
  })

  it('returns nothing without a key, a query, or when the provider fails', async () => {
    delete process.env.UNSPLASH_ACCESS_KEY
    expect(await searchPreviewPhotos('kente', 4)).toEqual([])
    process.env.UNSPLASH_ACCESS_KEY = 'test-key'
    expect(await searchPreviewPhotos('   ', 4)).toEqual([])
    const failing = (async () => { throw new Error('offline') }) as unknown as typeof fetch
    expect(await searchPreviewPhotos('adinkra stamp', 4, failing)).toEqual([])
  })
})
