import { mediaBaseUrl, mediaKey } from '../store/image-storage'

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
