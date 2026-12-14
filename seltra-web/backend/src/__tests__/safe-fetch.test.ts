import { assertPublicHttpUrl, isBlockedAddress, readLimited, safeFetch, UnsafeUrlError } from '../common/safe-fetch'

describe('safe fetch (SSRF guard)', () => {
  const realFetch = global.fetch
  afterEach(() => { global.fetch = realFetch })

  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
    '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', 'not-an-ip',
  ])('blocks %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true)
  })

  it.each(['8.8.8.8', '104.16.0.1', '2606:4700::1111', '::ffff:808:808'])('allows public %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(false)
  })

  it.each([
    'file:///etc/passwd', 'ftp://example.com/x', 'http://user:pass@example.com/', 'http://example.com:8080/',
    'http://localhost/', 'http://api.internal/', 'http://printer.local/', 'http://169.254.169.254/latest/meta-data',
    'http://[::ffff:127.0.0.1]/', 'http://127.1/', 'http://2130706433/', 'not a url',
  ])('refuses %s', async (url) => {
    await expect(assertPublicHttpUrl(url)).rejects.toBeInstanceOf(UnsafeUrlError)
  })

  it('accepts a public IP literal', async () => {
    await expect(assertPublicHttpUrl('https://8.8.8.8/x.png')).resolves.toBeInstanceOf(URL)
  })

  it('re-checks a redirect and refuses one that points inside', async () => {
    const fetcher = jest.fn(async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } }))
    global.fetch = fetcher as unknown as typeof fetch
    await expect(safeFetch('https://8.8.8.8/image.png')).rejects.toBeInstanceOf(UnsafeUrlError)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect((fetcher.mock.calls[0] as unknown[])[1]).toMatchObject({ redirect: 'manual' })
  })

  it('stops after three redirects', async () => {
    global.fetch = jest.fn(async () => new Response(null, { status: 301, headers: { location: 'https://8.8.4.4/next' } })) as unknown as typeof fetch
    await expect(safeFetch('https://8.8.8.8/start')).rejects.toThrow('Too many redirects')
  })

  it('reads within the limit and refuses past it', async () => {
    await expect(readLimited(new Response('hello'), 10)).resolves.toEqual(Buffer.from('hello'))
    await expect(readLimited(new Response('x'.repeat(20)), 10)).rejects.toThrow('File is too large')
    await expect(readLimited(new Response('x', { headers: { 'content-length': '999' } }), 10)).rejects.toThrow('File is too large')
  })
})
