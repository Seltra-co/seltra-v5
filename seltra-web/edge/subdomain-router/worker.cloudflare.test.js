import test, { beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import worker, { browserCacheControl, hostCache, routeCache, sitePath } from './worker.js'

const SITE = 'sites/app_1/dep_cf_new'
const OLD_SITE = 'sites/app_1/dep_cf_old'
const originalFetch = globalThis.fetch
let routes
let hosts
let files
let reads

beforeEach(() => {
  routeCache.clear()
  hostCache.clear()
  routes = {}
  hosts = {}
  reads = []
  files = {
    [`${SITE}/files/index.html`]: '<!doctype html><script type="module" src="/assets/index-AbCd1234.js"></script>',
    [`${SITE}/files/assets/index-AbCd1234.js`]: 'console.log("new")',
    [`${SITE}/files/robots.txt`]: 'User-agent: *',
    [`${OLD_SITE}/files/assets/index-Old99999.js`]: 'console.log("old")',
  }
  globalThis.fetch = async () => { throw new Error('a Cloudflare-hosted site must never be proxied') }
})
afterEach(() => { globalThis.fetch = originalFetch })

function object(key) {
  const body = files[key]
  if (body === undefined) return null
  return { body: new Response(body).body, size: Buffer.byteLength(body), httpEtag: `"etag-${key.length}"` }
}

function env(extra = {}) {
  return {
    ROUTES: { async get(key) {
      if (key.startsWith('hosts/')) { const rec = hosts[key.slice(6, -5)]; return rec ? { json: async () => rec } : null }
      if (key.startsWith('routes/')) { const rec = routes[key.slice(7, -5)]; return rec ? { json: async () => rec } : null }
      reads.push(key)
      return object(key)
    } },
    ...extra,
  }
}

function cfRoute(overrides = {}) {
  return { v: 2, provider: 'cloudflare', slug: 'shop', tenantId: 'tenant_1', appId: 'app_1', deploymentId: 'dep_cf_new', site: SITE, entry: 'assets/index-AbCd1234.js', sha: 'a'.repeat(40), updatedAt: new Date().toISOString(), ...overrides }
}

test('serves the app shell at / from R2, marked with the deployment and revalidated by browsers', async () => {
  routes.shop = cfRoute()
  const response = await worker.fetch(new Request('https://shop.seltra.co/'), env())
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-seltra-deployment'), 'dep_cf_new')
  assert.match(response.headers.get('content-type'), /text\/html/)
  assert.equal(response.headers.get('cache-control'), 'public, max-age=0, must-revalidate, no-transform')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.match(await response.text(), /index-AbCd1234\.js/)
})

test('deep links without an extension get the app shell (single-page routing)', async () => {
  routes.shop = cfRoute()
  const response = await worker.fetch(new Request('https://shop.seltra.co/products/42?ref=ig'), env())
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /text\/html/)
})

test('hashed assets are served with their type and cached for a year', async () => {
  routes.shop = cfRoute()
  const response = await worker.fetch(new Request('https://shop.seltra.co/assets/index-AbCd1234.js'), env())
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /javascript/)
  assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  assert.equal(await response.text(), 'console.log("new")')
})

test('a missing file is a real 404, not the app shell', async () => {
  routes.shop = cfRoute()
  const response = await worker.fetch(new Request('https://shop.seltra.co/assets/missing-12345678.js'), env())
  assert.equal(response.status, 404)
  assert.equal(response.headers.get('cache-control'), 'no-store')
})

test('a page loaded before a publish can still fetch the previous build\'s hashed files', async () => {
  routes.shop = cfRoute()
  routes['shop.prev'] = cfRoute({ deploymentId: 'dep_cf_old', site: OLD_SITE })
  const response = await worker.fetch(new Request('https://shop.seltra.co/assets/index-Old99999.js'), env())
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'console.log("old")')
})

test('path traversal and malformed paths never reach storage', async () => {
  routes.shop = cfRoute()
  for (const path of ['/..%2F..%2Fsites%2Fother%2Fmanifest.json', '/%00', '/a%5Cb', '/%E0%A4%A']) {
    reads = []
    const response = await worker.fetch(new Request(`https://shop.seltra.co${path}`), env())
    assert.equal(response.status, 400, path)
    assert.deepEqual(reads, [], path)
  }
  // Dot segments are resolved by the URL parser before the Worker sees them, so they stay inside the site.
  assert.equal(new URL('https://shop.seltra.co/a/%2e%2e/b').pathname, '/b')
  assert.equal(sitePath('/'), 'index.html')
  assert.equal(sitePath('/docs/'), 'docs/index.html')
})

test('conditional and HEAD requests are answered without a body', async () => {
  routes.shop = cfRoute()
  const first = await worker.fetch(new Request('https://shop.seltra.co/robots.txt'), env())
  const etag = first.headers.get('etag')
  assert.ok(etag)
  const notModified = await worker.fetch(new Request('https://shop.seltra.co/robots.txt', { headers: { 'if-none-match': etag } }), env())
  assert.equal(notModified.status, 304)
  const head = await worker.fetch(new Request('https://shop.seltra.co/robots.txt', { method: 'HEAD' }), env())
  assert.equal(head.status, 200)
  // The store's file gets a sitemap line, so the length is that of the served text.
  assert.equal(head.headers.get('content-length'), String('User-agent: *\n\nSitemap: https://shop.seltra.co/sitemap.xml\n'.length))
  assert.equal(await head.text(), '')
})

test('a static site only accepts GET and HEAD', async () => {
  routes.shop = cfRoute()
  const response = await worker.fetch(new Request('https://shop.seltra.co/', { method: 'POST', body: 'x' }), env())
  assert.equal(response.status, 405)
})

test('a malformed Cloudflare route record is ignored (never serves an arbitrary prefix)', async () => {
  routes.shop = cfRoute({ site: 'routes/../secrets' })
  let legacy = 0
  globalThis.fetch = async () => { legacy += 1; return new Response('legacy') }
  const response = await worker.fetch(new Request('https://shop.seltra.co/'), env())
  assert.equal(response.status, 404)
  assert.equal(legacy, 0)
})

test('a custom domain serves a Cloudflare-hosted project', async () => {
  routes.shop = cfRoute()
  hosts['mybrand.com'] = { hostname: 'mybrand.com', mode: 'serve', slug: 'shop', tenantId: 'tenant_1' }
  const response = await worker.fetch(new Request('https://mybrand.com/about'), env())
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-seltra-host'), '1')
  assert.equal(response.headers.get('x-seltra-deployment'), 'dep_cf_new')
})

test('the staging test-host header only works when staging is switched on', async () => {
  routes.shop = cfRoute()
  globalThis.fetch = async () => new Response('passthrough')
  const ignored = await worker.fetch(new Request('https://router.example.workers.dev/', { headers: { 'x-seltra-test-host': 'shop.seltra.co' } }), env())
  assert.equal(ignored.headers.get('x-seltra-deployment'), null)
  const staged = await worker.fetch(new Request('https://router.example.workers.dev/', { headers: { 'x-seltra-test-host': 'shop.seltra.co' } }), env({ STAGING_TEST_HOSTS: 'true' }))
  assert.equal(staged.headers.get('x-seltra-deployment'), 'dep_cf_new')
})

test('cache policy by file kind', () => {
  assert.equal(browserCacheControl('index.html'), 'public, max-age=0, must-revalidate, no-transform')
  assert.equal(browserCacheControl('assets/index-B2x9kQ1a.css'), 'public, max-age=31536000, immutable')
  assert.equal(browserCacheControl('favicon.ico'), 'public, max-age=3600')
  assert.equal(browserCacheControl('images/hero.png'), 'public, max-age=3600')
  // Real Vite output from the staging run, and real non-hashed images from the same app.
  assert.equal(browserCacheControl('assets/index-2i1fg6vc.js'), 'public, max-age=31536000, immutable')
  assert.equal(browserCacheControl('assets/index-B_qp_ZJX.css'), 'public, max-age=31536000, immutable')
  assert.equal(browserCacheControl('assets/product-photo-green-plastic-egg-crate.jpg'), 'public, max-age=3600')
  assert.equal(browserCacheControl('assets/product-photo-pallet-of-40-crates.jpg'), 'public, max-age=3600')
  assert.equal(browserCacheControl('assets/hero.jpg'), 'public, max-age=3600')
})

test('plain http is redirected to https (301 for GET, 308 for a POST)', async () => {
  const get = await worker.fetch(new Request('http://shop.seltra.co/courts?x=1'), { ROUTES: { get: async () => null } }, { waitUntil() {} })
  assert.equal(get.status, 301)
  assert.equal(get.headers.get('location'), 'https://shop.seltra.co/courts?x=1')
  const post = await worker.fetch(new Request('http://shop.seltra.co/api', { method: 'POST', body: 'x' }), { ROUTES: { get: async () => null } }, { waitUntil() {} })
  assert.equal(post.status, 308)
})
