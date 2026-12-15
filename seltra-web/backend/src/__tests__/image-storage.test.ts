import { mediaBaseUrl, mediaKey, uploadImageBuffer } from '../store/image-storage'

const R2_ENV = ['R2_BUCKET_ROUTES', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_S3_API_ENDPOINT', 'R2_API_TOKEN', 'R2_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN']

describe('image upload', () => {
  const saved: Record<string, string | undefined> = {}
  beforeEach(() => {
    for (const name of R2_ENV) { saved[name] = process.env[name]; delete process.env[name] }
    process.env.R2_BUCKET_ROUTES = 'routes-test'
    process.env.R2_ACCOUNT_ID = 'acct-test'
    process.env.CLOUDFLARE_API_TOKEN = 'token-test'
  })
  afterEach(() => {
    for (const name of R2_ENV) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name] }
  })

  it('writes through the Cloudflare API and returns the CDN URL', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetcher = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}', { status: 200 }) }) as unknown as typeof fetch
    const result = await uploadImageBuffer(Buffer.from('png').toString('base64'), 'image/png', 'seltra/t1/hero', fetcher)
    expect(result.secure_url).toMatch(/^https:\/\/cdn\.seltra\.co\/media\/seltra\/t1\/hero-[a-z0-9]+\.png$/)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toMatch(/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/acct-test\/r2\/buckets\/routes-test\/objects\/media\/seltra\/t1\/hero-[a-z0-9]+\.png$/)
    expect(calls[0].init.method).toBe('PUT')
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer token-test')
    expect((calls[0].init.headers as Record<string, string>)['content-type']).toBe('image/png')
  })

  it('fails loudly when the API refuses and there are no S3 keys to fall back on', async () => {
    const fetcher = (async () => new Response('denied', { status: 403 })) as unknown as typeof fetch
    await expect(uploadImageBuffer(Buffer.from('png').toString('base64'), 'image/png', 'seltra/t1/hero', fetcher)).rejects.toThrow(/403/)
  })
})

describe('image storage keys', () => {
  it('stores an image under media/ with a version, so a replaced picture gets a new URL', () => {
    expect(mediaKey('seltra/t1/products/p_1', 'image/png', 'v1')).toBe('media/seltra/t1/products/p_1-v1.png')
    expect(mediaKey('seltra/t1/products/p_1', 'image/png', 'v1')).not.toBe(mediaKey('seltra/t1/products/p_1', 'image/png', 'v2'))
  })

  it('keeps keys to safe path segments the CDN will serve', () => {
    expect(mediaKey('../seltra//t 1/hero?x=1', 'image/jpeg', 'v1')).toBe('media/seltra/t-1/hero-x-1-v1.jpg')
    expect(mediaKey('engine/ws/abc', 'image/webp', 'v1')).toMatch(/^media\/[A-Za-z0-9._/-]+\.webp$/)
  })

  it('refuses types the CDN does not serve', () => {
    expect(() => mediaKey('a', 'image/svg+xml')).toThrow(/Unsupported image type/)
    expect(() => mediaKey('a', 'text/html')).toThrow(/Unsupported image type/)
  })

  it('serves from cdn.seltra.co unless configured otherwise', () => {
    const saved = process.env.MEDIA_PUBLIC_BASE_URL
    delete process.env.MEDIA_PUBLIC_BASE_URL
    expect(mediaBaseUrl()).toBe('https://cdn.seltra.co')
    process.env.MEDIA_PUBLIC_BASE_URL = 'https://media.example.test/'
    expect(mediaBaseUrl()).toBe('https://media.example.test')
    if (saved === undefined) delete process.env.MEDIA_PUBLIC_BASE_URL
    else process.env.MEDIA_PUBLIC_BASE_URL = saved
  })
})
