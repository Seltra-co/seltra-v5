import { cleanBranding, isGenericTitle, llmsTxt, missingHead, monogramSvg, pageTitle, robotsTxt, sitemapXml, withSitemapLine } from './store-seo.js'

const ROOT_DOMAIN = 'seltra.co'
const PREVIEW_DOMAIN = `preview.${ROOT_DOMAIN}`
const LEGACY_ORIGIN = 'https://seltra-merchant.vercel.app'
const RESERVED = new Set([
  'www', 'web', 'api', 'admin', 'app', 'mail', 'send', 'dashboard', 'login', 'auth',
  'status', 'help', 'support', 'blog', 'cdn', 'assets', 'static',
])
const STATIC_PREFIXES = ['/_next/', '/favicon.ico', '/manifest.webmanifest', '/robots.txt', '/sitemap.xml']
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/
const ORIGIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/
const DEPLOYMENT_RE = /^[A-Za-z0-9_-]{6,80}$/
// Cloudflare-hosted sites: the immutable R2 prefix of one build, and a safe relative file path inside it.
const SITE_RE = /^sites\/[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{6,80}$/
const FILE_RE = /^[A-Za-z0-9._@~+-]+(?:\/[A-Za-z0-9._@~+-]+)*$/
const SHA_RE = /^[a-f0-9]{40,64}$/i
const ROUTE_TTL_MS = 5_000
const ROUTE_CACHE_MAX = 500
const routeCache = new Map()

function normalizeOrigin(value) {
  if (typeof value !== 'string') return null
  const host = value.toLowerCase()
  return ORIGIN_RE.test(host) ? host : null
}

function validateRoute(value, slug) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (value.provider === 'cloudflare') {
    if (value.slug !== slug || !DEPLOYMENT_RE.test(String(value.deploymentId || '')) || !SITE_RE.test(String(value.site || ''))) return null
    if (typeof value.tenantId !== 'string' || !value.tenantId || typeof value.appId !== 'string' || !value.appId) return null
    if (typeof value.entry !== 'string' || !FILE_RE.test(value.entry) || typeof value.sha !== 'string' || !SHA_RE.test(value.sha)) return null
    return value
  }
  const origin = normalizeOrigin(value.origin)
  if (!origin || value.slug !== slug || !DEPLOYMENT_RE.test(String(value.deploymentId || ''))) return null
  if (typeof value.tenantId !== 'string' || !value.tenantId || typeof value.appId !== 'string' || !value.appId) return null
  if (typeof value.vercelDeploymentId !== 'string' || !/^dpl_[A-Za-z0-9_-]{6,80}$/.test(value.vercelDeploymentId)) return null
  if (typeof value.sha !== 'string' || !/^[a-f0-9]{40,64}$/i.test(value.sha)) return null
  return { ...value, origin }
}

async function getRoute(env, slug, previous = false) {
  const now = Date.now()
  const cacheKey = previous ? `${slug}#prev` : slug
  const cached = routeCache.get(cacheKey)
  if (cached && now - cached.at < ROUTE_TTL_MS) return cached.value
  let value = null
  try {
    const object = await env.ROUTES.get(`routes/${slug}${previous ? '.prev' : ''}.json`)
    if (object) value = validateRoute(await object.json(), slug)
  } catch {
    value = null
  }
  if (routeCache.size >= ROUTE_CACHE_MAX) routeCache.clear()
  routeCache.set(cacheKey, { value, at: now })
  return value
}

// Custom domains: hosts/<hostname>.json is written by the Backend only after a domain is attached to a project.
// An unknown hostname is never served (no tenant is ever guessed from a Host header).
const HOST_RE = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const hostCache = new Map()

function validateHostRecord(value, host) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.hostname !== host) return null
  if (value.mode === 'serve') return typeof value.slug === 'string' && SLUG_RE.test(value.slug) ? value : null
  if (value.mode === 'redirect') {
    try {
      const target = new URL(value.redirectTo)
      // Only www -> apex of the same domain: a record can never redirect somewhere else (no open redirect).
      if (target.protocol !== 'https:' || target.hostname !== host.replace(/^www\./, '') || target.hostname === host) return null
      return { ...value, redirectTo: target.origin }
    } catch { return null }
  }
  return null
}

async function getHostRecord(env, host) {
  const now = Date.now()
  const cached = hostCache.get(host)
  if (cached && now - cached.at < ROUTE_TTL_MS) return cached.value
  let value = null
  try {
    const object = await env.ROUTES.get(`hosts/${host}.json`)
    if (object) value = validateHostRecord(await object.json(), host)
  } catch { value = null }
  if (hostCache.size >= ROUTE_CACHE_MAX) hostCache.clear()
  hostCache.set(host, { value, at: now })
  return value
}

function withHostMarker(response) {
  const headers = new Headers(response.headers)
  headers.set('x-seltra-host', '1')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

// Browser protections added to every store response. Stores may only be framed by Seltra itself (the dashboard
// preview) so a look-alike page cannot clickjack a checkout. A store that sends its own frame-ancestors keeps it.
const STORE_FRAME_ANCESTORS = "frame-ancestors 'self' https://seltra.co https://*.seltra.co"
const STORE_PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), hid=(), payment=(self), interest-cohort=()'

function hardenStoreResponse(response) {
  if (!response || response.status === 101 || response.webSocket) return response
  const headers = new Headers(response.headers)
  const csp = headers.get('content-security-policy') || ''
  if (!/frame-ancestors/i.test(csp)) headers.append('content-security-policy', STORE_FRAME_ANCESTORS)
  if (!headers.has('permissions-policy')) headers.set('permissions-policy', STORE_PERMISSIONS_POLICY)
  if (!headers.has('x-content-type-options')) headers.set('x-content-type-options', 'nosniff')
  if (!headers.has('referrer-policy')) headers.set('referrer-policy', 'strict-origin-when-cross-origin')
  if (!headers.has('strict-transport-security')) headers.set('strict-transport-security', 'max-age=31536000')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

// An unknown store name gets a real 404. The old V4 storefront rendered a demo shop for any name, which let anyone
// mint a convincing <anything>.seltra.co page. V4 stores that still need it are listed in LEGACY_STORE_SLUGS.
function legacyStoreSlugs(env) {
  return new Set(String(env.LEGACY_STORE_SLUGS || '').split(',').map((slug) => slug.trim().toLowerCase()).filter(Boolean))
}

function storeNotFound() {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Store not found · Seltra</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,sans-serif;background:#0b0b0c;color:#f4f4f5;text-align:center;padding:2rem"><main><p style="letter-spacing:.2em;font-size:.75rem;color:#a1a1aa;margin:0 0 1rem">SELTRA</p><h1 style="font-size:2rem;margin:0 0 .75rem">This store isn't here.</h1><p style="color:#a1a1aa;max-width:28rem;margin:0 auto 2rem">Check the address, or the store may have moved. Seltra stores only live at addresses their owners publish.</p><a href="https://seltra.co" style="display:inline-block;background:#f4f4f5;color:#0b0b0c;padding:.75rem 1.25rem;border-radius:999px;text-decoration:none;font-weight:600">Go to Seltra</a></main></body></html>`, {
    status: 404,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-seltra-host': '1' },
  })
}

function plainPage(status, title, text) {
  return new Response(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:system-ui;text-align:center;padding:4rem"><h1>${title}</h1><p>${text}</p></body>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-seltra-host': '1' },
  })
}

async function customHostRequest(request, env, ctx, url, host) {
  if (!env.ROUTES || !HOST_RE.test(host)) return new Response('Not found', { status: 404 })
  const record = await getHostRecord(env, host)
  if (!record) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
  if (record.mode === 'redirect') {
    return new Response(null, { status: 301, headers: { location: `${record.redirectTo}${url.pathname}${url.search}`, 'cache-control': 'public, max-age=300', 'x-seltra-host': '1' } })
  }
  const route = await getRoute(env, record.slug)
  if (!route) return plainPage(503, 'Coming soon', 'This site has not been published yet.')
  const response = await serveRoute(request, env, ctx, url, host, route)
  trackVisit(env, ctx, request, response, record.slug, url)
  return withHostMarker(response)
}

function unavailable() {
  return new Response('<!doctype html><meta charset="utf-8"><title>Temporarily unavailable</title><body style="font-family:system-ui;text-align:center;padding:4rem"><h1>This store is temporarily unavailable</h1><p>Please try again in a moment.</p></body>', {
    status: 503,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '10' },
  })
}

function stripDomain(cookie) {
  return cookie.replace(/;\s*domain\s*=\s*(?:"[^"]*"|[^;]*)/ig, '')
}

function prepareForwardedHeaders(request, publicHost) {
  const headers = new Headers(request.headers)
  for (const key of [...headers.keys()]) {
    const name = key.toLowerCase()
    if (name.startsWith('x-vercel-') || name.startsWith('x-seltra-') || name.startsWith('x-forwarded-') || ['forwarded', 'x-real-ip', 'x-client-ip', 'true-client-ip', 'x-cluster-client-ip'].includes(name)) headers.delete(key)
  }
  headers.set('x-forwarded-host', publicHost)
  headers.set('x-forwarded-proto', 'https')
  const clientIp = request.headers.get('cf-connecting-ip')
  if (clientIp) {
    headers.set('x-forwarded-for', clientIp)
    headers.set('x-real-ip', clientIp)
  }
  return headers
}

function cleanProviderResponse(response, publicHost, origin, deploymentId, head = false) {
  const headers = new Headers(response.headers)
  for (const key of [...headers.keys()]) {
    const name = key.toLowerCase()
    if (name.startsWith('x-vercel-') || name === 'x-matched-path' || name === 'x-seltra-deployment') headers.delete(key)
  }
  const location = headers.get('location')
  if (location) headers.set('location', rewriteLocation(location, origin, publicHost))
  const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : (response.headers.get('set-cookie') ? [response.headers.get('set-cookie')] : [])
  if (cookies.length) {
    headers.delete('set-cookie')
    for (const cookie of cookies) headers.append('set-cookie', stripDomain(cookie))
  }
  if (deploymentId) headers.set('x-seltra-deployment', deploymentId)
  const bodyless = head || response.status === 204 || response.status === 304
  return new Response(bodyless ? null : response.body, { status: response.status, statusText: response.statusText, headers })
}

function rewriteLocation(location, origin, publicHost) {
  if (!location) return location
  try {
    const target = new URL(location, `https://${origin}`)
    if (target.hostname.toLowerCase() !== origin) return location
    target.hostname = publicHost
    return target.toString()
  } catch {
    return location
  }
}

async function proxyToApp(request, url, publicHost, route) {
  const upstreamUrl = new URL(url.pathname + url.search, `https://${route.origin}`)
  const headers = prepareForwardedHeaders(request, publicHost)
  let upstream
  try {
    const forwarded = new Request(upstreamUrl, request)
    for (const key of [...forwarded.headers.keys()]) forwarded.headers.delete(key)
    for (const [key, value] of headers) forwarded.headers.set(key, value)
    upstream = await fetch(forwarded, { redirect: 'manual' })
  } catch {
    return unavailable()
  }
  if (upstream.headers.has('x-vercel-error') || upstream.status >= 500) return unavailable()
  return cleanProviderResponse(upstream, publicHost, route.origin, route.deploymentId, request.method === 'HEAD')
}

// ---- Cloudflare-hosted sites (served from R2) ---------------------------------------------------------------

const TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8', xml: 'application/xml; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', pdf: 'application/pdf',
  wasm: 'application/wasm', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
}
// Vite writes content-hashed names into assets/ as <name>-<8-char hash>.<ext> (index-B2x9kQ1a.js, index-2i1fg6vc.js);
// those never change, so browsers keep them a year. A plain word is not a hash: product-photo-wholesale.jpg or
// hero-products.jpg can be replaced by a later build under the same name, so they only get an hour.
const HASH_SUFFIX_RE = /(?:^|\/)assets\/[^/]+-([A-Za-z0-9_-]{8})\.[A-Za-z0-9]+$/

function isHashedAsset(path) {
  const match = HASH_SUFFIX_RE.exec(path)
  return Boolean(match && /[A-Z0-9_]/.test(match[1]))
}

function extensionOf(path) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

function browserCacheControl(path) {
  // no-transform: zone features that rewrite HTML on the way out drop its ETag, so repeat visits re-download the page.
  if (path.endsWith('.html')) return 'public, max-age=0, must-revalidate, no-transform'
  if (isHashedAsset(path)) return 'public, max-age=31536000, immutable'
  return 'public, max-age=3600'
}

function siteBucket(env) {
  return env.SITES || env.ROUTES
}

/**
 * Reads one file of one immutable build. The edge cache key includes the build prefix, so a cached copy can never
 * outlive the deployment it belongs to: a new publish is a new prefix.
 */
async function readSiteFile(env, ctx, site, path) {
  const cacheKey = new Request(`https://site-cache.seltra.internal/${site}/${path}`)
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null
  if (cache) {
    const hit = await cache.match(cacheKey).catch(() => null)
    if (hit) return { body: hit.body, etag: hit.headers.get('etag') || '', size: Number(hit.headers.get('content-length')) || null }
  }
  const bucket = siteBucket(env)
  if (!bucket) return null
  const object = await bucket.get(`${site}/files/${path}`).catch(() => null)
  if (!object) return null
  const etag = object.httpEtag || ''
  if (!cache || !ctx || typeof ctx.waitUntil !== 'function' || !object.body || typeof object.body.tee !== 'function') return { body: object.body, etag, size: object.size }
  const [forClient, forCache] = object.body.tee()
  const headers = { etag, 'cache-control': 'public, max-age=31536000, immutable', ...(Number.isFinite(object.size) ? { 'content-length': String(object.size) } : {}) }
  ctx.waitUntil(cache.put(cacheKey, new Response(forCache, { headers })).catch(() => undefined))
  return { body: forClient, etag, size: object.size }
}

function siteHeaders(path, etag, deploymentId) {
  const headers = new Headers({
    'content-type': TYPES[extensionOf(path)] || 'application/octet-stream',
    'cache-control': browserCacheControl(path),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'strict-transport-security': 'max-age=31536000',
    'x-seltra-deployment': deploymentId,
  })
  if (etag) headers.set('etag', etag)
  return headers
}

// Images Seltra stores (snapshots, generated pictures, merchant uploads) live in the routes bucket under media/ and
// are served at https://cdn.seltra.co/media/<key>. Every upload has its own versioned key, so a year of caching is safe.
const MEDIA_HOST = `cdn.${ROOT_DOMAIN}`
const MEDIA_RE = /^media\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+){0,6}$/
const MEDIA_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' }

async function serveMedia(request, env, ctx, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } })
  const key = url.pathname.slice(1)
  const type = MEDIA_TYPES[key.slice(key.lastIndexOf('.') + 1).toLowerCase()]
  if (!MEDIA_RE.test(key) || key.includes('..') || !type || !env.ROUTES) return new Response('Not found', { status: 404 })
  const headers = new Headers({
    'content-type': type,
    'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
    'access-control-allow-origin': '*',
    'cross-origin-resource-policy': 'cross-origin',
    'strict-transport-security': 'max-age=31536000',
  })
  const cacheKey = new Request(`https://media-cache.seltra.internal/${key}`)
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null
  const hit = cache ? await cache.match(cacheKey).catch(() => null) : null
  if (hit) {
    const etag = hit.headers.get('etag')
    if (etag) headers.set('etag', etag)
    if (etag && request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers })
    return new Response(request.method === 'HEAD' ? null : hit.body, { status: 200, headers })
  }
  const object = await env.ROUTES.get(key).catch(() => null)
  if (!object) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
  if (object.httpEtag) headers.set('etag', object.httpEtag)
  if (Number.isFinite(object.size)) headers.set('content-length', String(object.size))
  if (object.httpEtag && request.headers.get('if-none-match') === object.httpEtag) return new Response(null, { status: 304, headers })
  let body = object.body
  if (cache && ctx && typeof ctx.waitUntil === 'function' && body && typeof body.tee === 'function') {
    const [forClient, forCache] = body.tee()
    body = forClient
    ctx.waitUntil(cache.put(cacheKey, new Response(forCache, { headers })).catch(() => undefined))
  }
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers })
}

function notFoundPage(deploymentId) {
  return new Response('<!doctype html><meta charset="utf-8"><title>Page not found</title><body style="font-family:system-ui;text-align:center;padding:4rem"><h1>Page not found</h1><p>This page does not exist.</p></body>', {
    status: 404,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-seltra-deployment': deploymentId },
  })
}

/** A request path as a file inside the build, or null when it is not a safe path. */
function sitePath(pathname) {
  let decoded
  try { decoded = decodeURIComponent(pathname) } catch { return null }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').some((part) => part === '..' || part === '.')) return null
  let path = decoded.replace(/^\/+/, '')
  if (path === '' || path.endsWith('/')) path += 'index.html'
  return FILE_RE.test(path) ? path : null
}

// "Powered by Seltra" badge. Free stores show it on every page load (a visitor can close it for that visit);
// premium stores never show it. The plan is read from the Backend when the page is served, so an upgrade or
// downgrade reaches the live site within minutes without a republish. When the answer is unknown, no badge.
const BRANDING_TTL_MS = 120_000
const BRANDING_CACHE_MAX = 2000
const brandingCache = new Map()
const DEFAULT_BRANDING_API = 'https://seltra-v5-merchant-backend.onrender.com'

const NO_BRANDING = Object.freeze({ badge: false, tier: 'free', name: '', products: [] })

/** What the Backend says about a store: the badge decision and the store's own search identity. Unknown means no badge, no extras. */
async function loadBranding(env, ctx, slug) {
  if (!slug) return NO_BRANDING
  const now = Date.now()
  const hit = brandingCache.get(slug)
  if (hit && now - hit.at < BRANDING_TTL_MS) return hit.data
  const origin = String(env.BRANDING_API_ORIGIN || DEFAULT_BRANDING_API).replace(/\/+$/, '')
  const url = `${origin}/api/v5/storefront/${encodeURIComponent(slug)}/branding`
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null
  const cacheKey = new Request(`https://branding-cache.seltra.internal/${slug}`)
  let data = hit ? hit.data : NO_BRANDING
  try {
    let response = cache ? await cache.match(cacheKey).catch(() => null) : null
    if (!response) {
      response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(1200) })
      if (response.ok && cache && ctx && typeof ctx.waitUntil === 'function') {
        const copy = new Response(response.clone().body, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=120' } })
        ctx.waitUntil(cache.put(cacheKey, copy).catch(() => undefined))
      }
    }
    if (response.ok) {
      const body = await response.json()
      data = typeof body?.badge === 'boolean' ? cleanBranding(body) : NO_BRANDING
      if (brandingCache.size >= BRANDING_CACHE_MAX) brandingCache.clear()
      brandingCache.set(slug, { data, at: now })
    }
  } catch { /* keep the last known answer, or no badge */ }
  return data
}

async function storeShowsBadge(env, ctx, slug) { return (await loadBranding(env, ctx, slug)).badge }

function brandingFingerprint(b) {
  const text = JSON.stringify([b.badge, b.tier, b.name, b.description, b.businessType, b.city, b.country, b.products])
  let h = 2166136261
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(36)
}

const BADGE_REVEAL_EVERY_LOAD = '<script>try{localStorage.removeItem("seltra-attribution-seen")}catch(e){}</script>'

class RemoveElement { element(element) { element.remove() } }
class PrependToHead { constructor(html) { this.html = html } element(element) { element.prepend(this.html, { html: true }) } }

function applyBranding(response, branding, url) {
  if (typeof HTMLRewriter === 'undefined') return response
  const rewriter = new HTMLRewriter()
  const badge = branding.badge
  if (!badge) rewriter.on('#seltra-attribution', new RemoveElement())
  if (branding.name) {
    // The store's own search identity: fill in only what the page lacks, and never the Seltra mark as its icon.
    const seen = { icon: false, description: false, canonical: false, og: false, twitter: false, ld: false, title: '', siteName: '', descriptionText: '' }
    let titleText = ''
    rewriter
      .on('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]', { element(el) {
        if (/seltra-mark|vite\.svg|(^|\/)favicon\.ico$/i.test(el.getAttribute('href') || '')) el.remove()
        else seen.icon = true
      } })
      .on('meta[name="description"]', { element(el) { const text = (el.getAttribute('content') || '').replace(/\s+/g, ' ').trim(); if (text) { seen.description = true; seen.descriptionText = text.slice(0, 300) } else el.remove() } })
      .on('link[rel="canonical"]', { element() { seen.canonical = true } })
      .on('meta[property^="og:"]', { element() { seen.og = true } })
      // The store's own name for itself, when it states one, is what search and assistants should show.
      .on('meta[property="og:site_name"]', { element(el) { seen.siteName = (el.getAttribute('content') || '').trim().slice(0, 120) } })
      // Link previews in chat apps ignore a relative image address, so it is made absolute.
      .on('meta[property="og:image"], meta[name="twitter:image"]', { element(el) {
        const content = (el.getAttribute('content') || '').trim()
        if (content.startsWith('/') && !content.startsWith('//')) el.setAttribute('content', url.origin + content)
      } })
      .on('meta[name^="twitter:"]', { element() { seen.twitter = true } })
      .on('script[type="application/ld+json"]', { element() { seen.ld = true } })
      .on('title', { text(chunk) {
        titleText += chunk.text
        if (!chunk.lastInTextNode) { chunk.remove(); return }
        const generic = isGenericTitle(titleText)
        seen.title = generic ? '' : titleText.trim()
        chunk.replace(generic ? pageTitle(branding) : titleText)
      } })
    const origin = url.origin
    rewriter.on('head', { element(el) {
      if (badge) el.prepend(BADGE_REVEAL_EVERY_LOAD, { html: true })
      el.onEndTag((end) => { end.before(missingHead(origin, url.pathname, seen.siteName ? { ...branding, name: seen.siteName } : branding, seen), { html: true }) })
    } })
  } else if (badge) rewriter.on('head', new PrependToHead(BADGE_REVEAL_EVERY_LOAD))
  return rewriter.transform(response)
}

const SYNTHETIC_FILES = new Set(['robots.txt', 'sitemap.xml', 'llms.txt', 'seltra-favicon.svg'])

/** Files every store should have even when its own build ships none: robots, sitemap, llms.txt (premium) and its favicon. */
function syntheticFile(path, url, branding, slug, deploymentId) {
  if (!SYNTHETIC_FILES.has(path) || !branding.name) return null
  const origin = url.origin
  let body, type
  if (path === 'robots.txt') { body = robotsTxt(origin); type = 'text/plain; charset=utf-8' }
  else if (path === 'sitemap.xml') { body = sitemapXml(origin); type = 'application/xml; charset=utf-8' }
  else if (path === 'seltra-favicon.svg') { body = monogramSvg(branding.name, branding.color, slug); type = 'image/svg+xml' }
  else if (branding.tier === 'premium') { body = llmsTxt(origin, branding); type = 'text/plain; charset=utf-8' }
  else return null
  return new Response(body, { status: 200, headers: { 'content-type': type, 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff', 'x-seltra-deployment': deploymentId } })
}

function discard(body) {
  if (body && typeof body.cancel === 'function') body.cancel().catch(() => undefined)
}

async function serveSite(request, env, ctx, url, route, slug) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD', 'cache-control': 'no-store', 'x-seltra-deployment': route.deploymentId } })
  }
  const path = sitePath(url.pathname)
  if (!path) return new Response('Bad request', { status: 400, headers: { 'cache-control': 'no-store', 'x-seltra-deployment': route.deploymentId } })
  let servedPath = path
  let file = await readSiteFile(env, ctx, route.site, path)
  if (!file && SYNTHETIC_FILES.has(path)) {
    const synthetic = syntheticFile(path, url, await loadBranding(env, ctx, slug || route.slug), slug || route.slug, route.deploymentId)
    if (synthetic) return request.method === 'HEAD' ? new Response(null, { status: 200, headers: synthetic.headers }) : synthetic
  }
  if (!file && extensionOf(path)) {
    // Version skew: a page loaded just before a publish may still ask for the previous build's hashed files.
    const previous = slug ? await getRoute(env, slug, true) : null
    if (previous && previous.provider === 'cloudflare' && previous.site !== route.site) file = await readSiteFile(env, ctx, previous.site, path)
    if (!file) return notFoundPage(route.deploymentId)
  }
  if (!file) {
    // Single-page app: every route without a file extension is the app shell.
    servedPath = 'index.html'
    file = await readSiteFile(env, ctx, route.site, servedPath)
    if (!file) return unavailable()
  }
  const isHtml = servedPath.endsWith('.html')
  const branding = isHtml ? await loadBranding(env, ctx, slug || route.slug) : NO_BRANDING
  // The badge and the store's search identity are part of the page: a plan or catalogue change must not be hidden behind a 304 for the old page.
  const etag = isHtml && file.etag ? `${file.etag.replace(/"$/, '')}-b${branding.badge ? 1 : 0}${branding.name ? `-${brandingFingerprint(branding)}` : ''}"` : file.etag
  const headers = siteHeaders(servedPath, etag, route.deploymentId)
  const match = request.headers.get('if-none-match')
  if (etag && match && match.split(',').some((tag) => tag.trim() === etag || tag.trim() === `W/${etag}`)) {
    discard(file.body)
    return new Response(null, { status: 304, headers })
  }
  // robots.txt is rewritten below (a sitemap line is added when the store's own file has none), so its size is not the file's.
  const isRobots = servedPath === 'robots.txt'
  let robotsBody = ''
  if (isRobots) {
    robotsBody = withSitemapLine(await new Response(file.body).text(), url.origin)
    headers.set('content-length', String(new TextEncoder().encode(robotsBody).length))
  } else if (!isHtml && typeof file.size === 'number' && Number.isFinite(file.size)) headers.set('content-length', String(file.size))
  if (request.method === 'HEAD') {
    discard(file.body)
    return new Response(null, { status: 200, headers })
  }
  if (isRobots) return new Response(robotsBody, { status: 200, headers })
  const response = new Response(file.body, { status: 200, headers })
  return isHtml ? applyBranding(response, branding, url) : response
}

/** Serves a published route from wherever its deployment lives. */
async function serveRoute(request, env, ctx, url, host, route, slug = route.slug) {
  if (route.provider === 'cloudflare') return serveSite(request, env, ctx, url, route, slug)
  return proxyToApp(request, url, host, route)
}

function hasBody(method) {
  return !['GET', 'HEAD'].includes(method)
}

async function legacyRequest(request, url, host, subdomain) {
  const reserved = RESERVED.has(subdomain) || subdomain.includes('.')
  const staticAsset = STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
  const targetPath = reserved || staticAsset ? url.pathname : `/store/${subdomain}${url.pathname === '/' ? '' : url.pathname}`
  const target = new URL(targetPath + url.search, LEGACY_ORIGIN)
  const headers = prepareForwardedHeaders(request, host)
  const forwarded = new Request(target, request)
  for (const key of [...forwarded.headers.keys()]) forwarded.headers.delete(key)
  for (const [key, value] of headers) forwarded.headers.set(key, value)
  try {
    const response = await fetch(forwarded, { redirect: 'manual' })
    if (response.status >= 500 || response.headers.has('x-vercel-error')) return unavailable()
    return cleanProviderResponse(response, host, 'seltra-merchant.vercel.app', null, request.method === 'HEAD')
  } catch { return unavailable() }
}

// Page-view counting for published apps (optional): when the Worker has an Analytics Engine binding named VISITS
// it writes one data point per real page load. Layout: index1 = slug, blob1 = slug, blob2 = path, blob3 = source,
// blob4 = country, blob5 = device, blob6 = visitor hash. Nothing identifies a person: the hash mixes the day, the
// slug, the IP and the browser string (plus the optional VISIT_SALT secret) and changes every day.
const BOT_RE = /bot|crawl|spider|slurp|headless|monitor|uptime|lighthouse|preview|curl|wget|python-requests|go-http-client/i
const SEARCH_RE = /(^|\.)(google|bing|duckduckgo|yahoo|baidu|ecosia|yandex|brave)\./i
const SOCIAL_RE = /(^|\.)(facebook|instagram|t\.co|twitter|x\.com|linkedin|tiktok|whatsapp|youtube|pinterest|reddit|snapchat|telegram)(\.|$)/i

function classifySource(referrer, host) {
  if (!referrer) return 'direct'
  let referrerHost
  try { referrerHost = new URL(referrer).hostname.toLowerCase() } catch { return 'direct' }
  if (referrerHost === host) return 'direct'
  if (SEARCH_RE.test(referrerHost)) return 'search'
  if (SOCIAL_RE.test(referrerHost)) return 'social'
  return 'referral'
}

function classifyDevice(userAgent) {
  if (/ipad|tablet/i.test(userAgent)) return 'tablet'
  if (/mobi|iphone|android/i.test(userAgent)) return 'mobile'
  return 'desktop'
}

async function visitorHash(request, slug, salt) {
  const day = new Date().toISOString().slice(0, 10)
  const material = [day, slug, request.headers.get('cf-connecting-ip') || '', request.headers.get('user-agent') || '', salt || ''].join('|')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material))
  return [...new Uint8Array(digest)].slice(0, 8).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function isPageView(request, response) {
  if (request.method !== 'GET' || response.status !== 200) return false
  if (!(response.headers.get('content-type') || '').toLowerCase().includes('text/html')) return false
  const dest = request.headers.get('sec-fetch-dest')
  if (dest) return dest === 'document'
  return (request.headers.get('accept') || '').includes('text/html')
}

function trackVisit(env, ctx, request, response, slug, url) {
  if (!env.VISITS || typeof env.VISITS.writeDataPoint !== 'function' || !isPageView(request, response)) return
  const userAgent = request.headers.get('user-agent') || ''
  if (!userAgent || BOT_RE.test(userAgent)) return
  const job = visitorHash(request, slug, env.VISIT_SALT).then((hash) => {
    env.VISITS.writeDataPoint({
      indexes: [slug],
      blobs: [slug, url.pathname.slice(0, 200), classifySource(request.headers.get('referer'), url.hostname), (request.cf && request.cf.country) || 'XX', classifyDevice(userAgent), hash],
      doubles: [1],
    })
  }).catch(() => undefined)
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(job)
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    // Plain HTTP must never serve a store (HSTS only helps browsers that already visited over HTTPS). GET/HEAD move
    // permanently; other methods get 308 so a form post is not silently turned into a GET.
    if (url.protocol === 'http:' && env.STAGING_TEST_HOSTS !== 'true') {
      url.protocol = 'https:'
      return Response.redirect(url.toString(), ['GET', 'HEAD'].includes(request.method) ? 301 : 308)
    }
    let host = url.hostname.toLowerCase()
    // Staging only (never set in production): the Worker answers on workers.dev, so a test names the store host.
    if (env.STAGING_TEST_HOSTS === 'true') {
      const testHost = (request.headers.get('x-seltra-test-host') || '').toLowerCase()
      if (/^[a-z0-9.-]{3,253}$/.test(testHost)) host = testHost
    }
    if (host !== ROOT_DOMAIN && !host.endsWith(`.${ROOT_DOMAIN}`)) return hardenStoreResponse(await customHostRequest(request, env, ctx, url, host))
    // The marketing site is the current Vercel project on www (its canonical host), not the legacy app: pass it through.
    if (host === ROOT_DOMAIN || host === `www.${ROOT_DOMAIN}`) return fetch(request)
    // Builder previews (preview.seltra.co and <workspace>-app-<n>.preview.seltra.co) belong to Core on Render, which DNS
    // points at directly. The *.seltra.co route also matches them, so hand them straight to their origin.
    if (host === PREVIEW_DOMAIN || host.endsWith(`.${PREVIEW_DOMAIN}`)) return fetch(request)
    if (host === MEDIA_HOST && url.pathname.startsWith('/media/')) return serveMedia(request, env, ctx, url)
    const subdomain = host.slice(0, -(ROOT_DOMAIN.length + 1))
    const reserved = RESERVED.has(subdomain) || subdomain.includes('.')
    const isStatic = STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
    // A published app owns every path on its hostname, /favicon.ico and /robots.txt included. The static-path
    // exception only protects the old shared storefront (legacyRequest), whose assets live at one shared origin.
    if (!reserved && SLUG_RE.test(subdomain) && env.ROUTES) {
      const route = await getRoute(env, subdomain)
      if (route) {
        const response = await serveRoute(request, env, ctx, url, host, route, subdomain)
        trackVisit(env, ctx, request, response, subdomain, url)
        return hardenStoreResponse(response)
      }
    }
    if (!reserved && env.ROUTES && !legacyStoreSlugs(env).has(subdomain)) return hardenStoreResponse(storeNotFound())
    return hardenStoreResponse(await legacyRequest(request, url, host, subdomain))
  },
}

export { applyBranding, brandingCache, loadBranding, storeShowsBadge, syntheticFile, browserCacheControl, hardenStoreResponse, classifyDevice, classifySource, getHostRecord, getRoute, hostCache, proxyToApp, routeCache, serveRoute, sitePath, trackVisit, validateHostRecord, validateRoute }
