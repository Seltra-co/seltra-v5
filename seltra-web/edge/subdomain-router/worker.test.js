import test, { beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import worker, { hostCache, routeCache } from './worker.js'

const originalFetch = globalThis.fetch
let calls
let route

beforeEach(() => {
  calls = []
  route = undefined
  routeCache.clear()
  hostCache.clear()
  hosts = {}
})
afterEach(() => { globalThis.fetch = originalFetch })

let hosts = {}
function env(extra = {}) {
  return { ...extra, ROUTES: { async get(key) {
    if (key.startsWith('hosts/')) { const rec = hosts[key.slice(6, -5)]; return rec ? { json: async () => rec } : null }
    assert.equal(key, 'routes/shop.json'); return route ? { json: async () => route } : null
  } } }
}
function validRoute(overrides = {}) {
  return { slug: 'shop', tenantId: 'tenant_1', appId: 'app_1', origin: 'shop-abc123.vercel.app', deploymentId: 'dep_123456', vercelDeploymentId: 'dpl_12345678', sha: 'a'.repeat(40), updatedAt: new Date().toISOString(), ...overrides }
}

test('an unmapped custom hostname is never served (no tenant is guessed from the Host header)', async () => {
  globalThis.fetch = async (request) => { calls.push(request.url); return new Response('ok') }
  const response = await worker.fetch(new Request('https://elsewhere.example/a'), env())
  assert.equal(response.status, 404)
  assert.deepEqual(calls, [])
})

test('a mapped custom domain serves its project and is marked as ours', async () => {
  route = validRoute()
  hosts['mybrand.com'] = { hostname: 'mybrand.com', mode: 'serve', slug: 'shop', tenantId: 'tenant_1' }
  globalThis.fetch = async (request) => { calls.push(request.url); return new Response('<html></html>', { headers: { 'content-type': 'text/html' } }) }
  const response = await worker.fetch(new Request('https://mybrand.com/menu?x=1'), env())
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-seltra-host'), '1')
  assert.deepEqual(calls, ['https://shop-abc123.vercel.app/menu?x=1'])
})

test('www redirects to the apex once, and a record can never redirect to another domain', async () => {
  hosts['www.mybrand.com'] = { hostname: 'www.mybrand.com', mode: 'redirect', redirectTo: 'https://mybrand.com' }
  const redirect = await worker.fetch(new Request('https://www.mybrand.com/a?b=1'), env())
  assert.equal(redirect.status, 301)
  assert.equal(redirect.headers.get('location'), 'https://mybrand.com/a?b=1')
  hosts['www.evil.com'] = { hostname: 'www.evil.com', mode: 'redirect', redirectTo: 'https://attacker.example' }
  assert.equal((await worker.fetch(new Request('https://www.evil.com/'), env())).status, 404)
  hosts['loop.com'] = { hostname: 'loop.com', mode: 'redirect', redirectTo: 'https://loop.com' }
  assert.equal((await worker.fetch(new Request('https://loop.com/'), env())).status, 404)
})

test('a custom domain whose project is not published shows a friendly 503, and a record for another host is ignored', async () => {
  hosts['mybrand.com'] = { hostname: 'mybrand.com', mode: 'serve', slug: 'shop', tenantId: 'tenant_1' }
  const pending = await worker.fetch(new Request('https://mybrand.com/'), env())
  assert.equal(pending.status, 503)
  assert.equal(pending.headers.get('x-seltra-host'), '1')
  hosts['other.com'] = { hostname: 'mybrand.com', mode: 'serve', slug: 'shop' }
  assert.equal((await worker.fetch(new Request('https://other.com/'), env())).status, 404)
})

test('reserved subdomains keep the legacy mapping; allow-listed V4 stores keep their store path', async () => {
  globalThis.fetch = async (request) => { calls.push(request.url); return new Response('legacy') }
  await worker.fetch(new Request('https://dashboard.seltra.co/'), env())
  assert.equal(calls[0], 'https://seltra-merchant.vercel.app/')
  await worker.fetch(new Request('https://bad_slug.seltra.co/a?b=1'), env({ LEGACY_STORE_SLUGS: 'bad_slug' }))
  assert.equal(calls[1], 'https://seltra-merchant.vercel.app/store/bad_slug/a?b=1')
})

test('an unknown store name is a 404, never the legacy demo storefront', async () => {
  globalThis.fetch = async (request) => { calls.push(request.url); return new Response('legacy') }
  for (const host of ['no-such-store.seltra.co', 'bad_slug.seltra.co']) {
    const response = await worker.fetch(new Request(`https://${host}/`), env())
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.match(response.headers.get('content-security-policy'), /frame-ancestors/)
  }
  assert.deepEqual(calls, [])
})

test('missing or invalid slug-mismatch route falls back to the legacy store path', async () => {
  globalThis.fetch = async (request) => { calls.push(request.url); return new Response('legacy') }
  route = validRoute({ slug: 'someone-else' })
  await worker.fetch(new Request('https://shop.seltra.co/products'), env({ LEGACY_STORE_SLUGS: 'shop' }))
  assert.equal(calls[0], 'https://seltra-merchant.vercel.app/store/shop/products')
})

test('route proxy streams response, rewrites redirects/cookies and strips provider headers', async () => {
  route = validRoute()
  globalThis.fetch = async (request, options) => {
    calls.push({ url: request.url, options, headers: request.headers })
    const headers = new Headers({ 'content-type': 'text/html', 'x-vercel-id': 'private', 'x-matched-path': '/hidden', location: 'https://shop-abc123.vercel.app/login?next=%2F', 'x-seltra-deployment': 'forged' })
    headers.append('set-cookie', 'a=1; Domain=.seltra.co; Path=/; Secure')
    headers.append('set-cookie', 'b=2; domain=seltra.co; HttpOnly')
    return new Response('app body', { status: 200, headers })
  }
  const request = new Request('https://shop.seltra.co/products?q=1', { headers: { 'x-vercel-client': 'forged', 'x-seltra-internal': 'forged', 'x-forwarded-for': '198.51.100.99', 'x-real-ip': '198.51.100.99', forwarded: 'for=198.51.100.99', 'cf-connecting-ip': '203.0.113.8' } })
  const response = await worker.fetch(request, env())
  assert.equal(calls[0].url, 'https://shop-abc123.vercel.app/products?q=1')
  assert.equal(calls[0].options.redirect, 'manual')
  assert.equal(calls[0].headers.get('x-vercel-client'), null)
  assert.equal(calls[0].headers.get('x-seltra-internal'), null)
  assert.equal(calls[0].headers.get('x-forwarded-host'), 'shop.seltra.co')
  assert.equal(calls[0].headers.get('x-forwarded-for'), '203.0.113.8')
  assert.equal(calls[0].headers.get('x-real-ip'), '203.0.113.8')
  assert.equal(calls[0].headers.get('forwarded'), null)
  assert.equal(await response.text(), 'app body')
  assert.equal(response.headers.get('x-vercel-id'), null)
  assert.equal(response.headers.get('x-matched-path'), null)
  assert.equal(response.headers.get('x-seltra-deployment'), 'dep_123456')
  assert.equal(response.headers.get('location'), 'https://shop.seltra.co/login?next=%2F')
  const cookies = response.headers.getSetCookie()
  assert.equal(cookies.length, 2)
  assert.ok(cookies.every((cookie) => !/domain=/i.test(cookie)))
})

test('upstream failures and Vercel deployment errors return a generic no-store 503', async () => {
  route = validRoute()
  globalThis.fetch = async () => { throw new Error('internal upstream URL should not be reflected') }
  let response = await worker.fetch(new Request('https://shop.seltra.co/'), env())
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.doesNotMatch(await response.text(), /vercel\.app|internal upstream/)
  globalThis.fetch = async () => new Response('private', { status: 404, headers: { 'x-vercel-error': 'DEPLOYMENT_NOT_FOUND' } })
  response = await worker.fetch(new Request('https://shop.seltra.co/'), env())
  assert.equal(response.status, 503)
})

test('HEAD and bodyless upstream statuses do not construct invalid response bodies', async () => {
  route = validRoute()
  globalThis.fetch = async (request) => new Response(null, { status: request.method === 'HEAD' ? 200 : 204 })
  const head = await worker.fetch(new Request('https://shop.seltra.co/', { method: 'HEAD' }), env())
  const noContent = await worker.fetch(new Request('https://shop.seltra.co/', { method: 'GET' }), env())
  assert.equal(head.status, 200)
  assert.equal(noContent.status, 204)
  assert.equal(noContent.body, null)
})

test('routed POST requests preserve their streaming body and method', async () => {
  route = validRoute()
  globalThis.fetch = async (request) => {
    calls.push({ method: request.method, body: await request.text() })
    return new Response('ok')
  }
  await worker.fetch(new Request('https://shop.seltra.co/api/orders', { method: 'POST', body: '{"item":"tea"}', headers: { 'content-type': 'application/json' } }), env())
  assert.deepEqual(calls[0], { method: 'POST', body: '{"item":"tea"}' })
})

test('legacy fallback strips spoofed control/forwarding headers and sanitizes provider response headers/cookies', async () => {
  globalThis.fetch = async (request) => {
    calls.push({ seltra: request.headers.get('x-seltra-admin'), vercel: request.headers.get('x-vercel-client'), forwarded: request.headers.get('x-forwarded-for') })
    return new Response('legacy', { headers: { 'x-vercel-id': 'private', 'x-seltra-deployment': 'forged', 'set-cookie': 'session=1; Domain=.seltra.co; Path=/' } })
  }
  const response = await worker.fetch(new Request('https://shop.seltra.co/', { headers: { 'x-seltra-admin': 'forged', 'x-vercel-client': 'forged', 'x-forwarded-for': '198.51.100.99' } }), env({ LEGACY_STORE_SLUGS: 'shop' }))
  assert.deepEqual(calls[0], { seltra: null, vercel: null, forwarded: null })
  assert.equal(response.headers.get('x-vercel-id'), null)
  assert.equal(response.headers.get('x-seltra-deployment'), null)
  assert.doesNotMatch(response.headers.get('set-cookie') || '', /domain=/i)
})

test('a published app serves its own /favicon.ico and /robots.txt instead of the shared storefront ones', async () => {
  route = validRoute()
  globalThis.fetch = async (request) => { calls.push(request.url); return new Response('icon', { headers: { 'content-type': 'image/png' } }) }
  for (const path of ['/favicon.ico', '/robots.txt']) {
    const response = await worker.fetch(new Request(`https://shop.seltra.co${path}`), env())
    assert.equal(response.headers.get('x-seltra-deployment'), 'dep_123456')
  }
  assert.deepEqual(calls, ['https://shop-abc123.vercel.app/favicon.ico', 'https://shop-abc123.vercel.app/robots.txt'])
})

function visitsEnv() {
  const points = []
  return { points, env: { ...env(), VISITS: { writeDataPoint: (point) => points.push(point) } } }
}
const pageRequest = (headers = {}) => new Request('https://shop.seltra.co/menu', { headers: { 'sec-fetch-dest': 'document', 'user-agent': 'Mozilla/5.0 (iPhone) Mobile Safari', referer: 'https://www.google.com/', ...headers } })
const htmlUpstream = () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

test('a real page load of a published app is counted once, with source, device and a hashed visitor', async () => {
  route = validRoute()
  globalThis.fetch = async () => htmlUpstream()
  const { points, env: withVisits } = visitsEnv()
  const pending = []
  await worker.fetch(pageRequest(), withVisits, { waitUntil: (promise) => pending.push(promise) })
  await Promise.all(pending)
  assert.equal(points.length, 1)
  assert.deepEqual(points[0].indexes, ['shop'])
  const [slug, path, source, country, device, hash] = points[0].blobs
  assert.deepEqual([slug, path, source, country, device], ['shop', '/menu', 'search', 'XX', 'mobile'])
  assert.match(hash, /^[0-9a-f]{16}$/)
})

test('bots, assets, non-GET requests and failed pages are not counted, and a missing binding is harmless', async () => {
  route = validRoute()
  const { points, env: withVisits } = visitsEnv()
  globalThis.fetch = async () => htmlUpstream()
  await worker.fetch(pageRequest({ 'user-agent': 'Googlebot/2.1' }), withVisits, undefined)
  await worker.fetch(pageRequest({ 'sec-fetch-dest': 'image' }), withVisits, undefined)
  await worker.fetch(new Request('https://shop.seltra.co/', { method: 'POST', headers: { 'user-agent': 'Mozilla/5.0' } }), withVisits, undefined)
  globalThis.fetch = async () => new Response('missing', { status: 404, headers: { 'content-type': 'text/html' } })
  await worker.fetch(pageRequest(), withVisits, undefined)
  await settle()
  assert.equal(points.length, 0)
  globalThis.fetch = async () => htmlUpstream()
  const response = await worker.fetch(pageRequest(), env(), undefined)
  assert.equal(response.status, 200)
})


test('every store response carries frame, permissions and transport protections', async () => {
  route = validRoute()
  globalThis.fetch = async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
  const response = await worker.fetch(new Request('https://shop.seltra.co/'), env())
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'self' https:\/\/seltra\.co https:\/\/\*\.seltra\.co/)
  assert.match(response.headers.get('permissions-policy'), /camera=\(\)/)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.ok(response.headers.get('strict-transport-security'))
})

test('a store that sets its own frame-ancestors keeps it', async () => {
  route = validRoute()
  globalThis.fetch = async () => new Response('<html></html>', { headers: { 'content-type': 'text/html', 'content-security-policy': "frame-ancestors 'none'" } })
  const response = await worker.fetch(new Request('https://shop.seltra.co/'), env())
  assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'")
})

test('www.seltra.co goes straight to its own origin (the current site), never the legacy app', async () => {
  globalThis.fetch = async (request) => { calls.push(request.url); return new Response('site') }
  const response = await worker.fetch(new Request('https://www.seltra.co/features?x=1'), env())
  assert.equal(await response.text(), 'site')
  assert.deepEqual(calls, ['https://www.seltra.co/features?x=1'])
})

test('builder preview hosts go straight to their own origin, never a store or the legacy app', async () => {
  globalThis.fetch = async (request) => { calls.push(request.url); return new Response('core preview') }
  for (const url of ['https://preview.seltra.co/', 'https://ws-a56ac12574d2-app-1.preview.seltra.co/x?y=1']) {
    const response = await worker.fetch(new Request(url), env())
    assert.equal(await response.text(), 'core preview')
  }
  assert.deepEqual(calls, ['https://preview.seltra.co/', 'https://ws-a56ac12574d2-app-1.preview.seltra.co/x?y=1'])
})

// Images stored by the Backend in R2 (media/...) are served at cdn.seltra.co.
function mediaEnv(objects) {
  return { ROUTES: { async get(key) { const bytes = objects[key]; return bytes ? { body: new Response(bytes).body, size: bytes.length, httpEtag: '"e1"' } : null } } }
}

test('cdn.seltra.co serves a stored image with its type and long caching', async () => {
  globalThis.fetch = async () => { throw new Error('media must not reach any origin') }
  const env = mediaEnv({ 'media/seltra/t1/hero-snapshot/1-abc.png': new Uint8Array([137, 80, 78, 71]) })
  const response = await worker.fetch(new Request('https://cdn.seltra.co/media/seltra/t1/hero-snapshot/1-abc.png'), env)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('access-control-allow-origin'), '*')
  assert.equal((await response.arrayBuffer()).byteLength, 4)
})

test('cdn.seltra.co refuses missing files, other types, path tricks and writes', async () => {
  globalThis.fetch = async () => { throw new Error('media must not reach any origin') }
  const env = mediaEnv({ 'media/a/x-1.html': new Uint8Array([60]) })
  // (A literal /media/../x is normalised by URL parsing before the Worker sees it, so encoded and odd forms are tested.)
  for (const path of ['/media/a/missing-1.png', '/media/a/x-1.html', '/media/a/%2e%2e/b.png', '/media/a//b.png', '/media/.png']) {
    const response = await worker.fetch(new Request(`https://cdn.seltra.co${path}`), env)
    assert.equal(response.status, 404, path)
  }
  const post = await worker.fetch(new Request('https://cdn.seltra.co/media/a/x-1.png', { method: 'POST', body: 'x' }), env)
  assert.equal(post.status, 405)
})
