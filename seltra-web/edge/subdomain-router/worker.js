const ROOT_DOMAIN = 'seltra.co'
const LEGACY_ORIGIN = 'https://seltra-merchant.vercel.app'
const RESERVED = new Set([
  'www', 'web', 'api', 'admin', 'app', 'mail', 'send', 'dashboard', 'login', 'auth',
  'status', 'help', 'support', 'blog', 'cdn', 'assets', 'static',
])
const STATIC_PREFIXES = ['/_next/', '/favicon.ico', '/manifest.webmanifest', '/robots.txt', '/sitemap.xml']
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/
const ORIGIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/
const DEPLOYMENT_RE = /^[A-Za-z0-9_-]{6,80}$/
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
  const origin = normalizeOrigin(value.origin)
  if (!origin || value.slug !== slug || !DEPLOYMENT_RE.test(String(value.deploymentId || ''))) return null
  if (typeof value.tenantId !== 'string' || !value.tenantId || typeof value.appId !== 'string' || !value.appId) return null
  if (typeof value.vercelDeploymentId !== 'string' || !/^dpl_[A-Za-z0-9_-]{6,80}$/.test(value.vercelDeploymentId)) return null
  if (typeof value.sha !== 'string' || !/^[a-f0-9]{40,64}$/i.test(value.sha)) return null
  return { ...value, origin }
}

async function getRoute(env, slug) {
  const now = Date.now()
  const cached = routeCache.get(slug)
  if (cached && now - cached.at < ROUTE_TTL_MS) return cached.value
  let value = null
  try {
    const object = await env.ROUTES.get(`routes/${slug}.json`)
    if (object) value = validateRoute(await object.json(), slug)
  } catch {
    value = null
  }
  if (routeCache.size >= ROUTE_CACHE_MAX) routeCache.clear()
  routeCache.set(slug, { value, at: now })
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
  const response = await proxyToApp(request, url, host, route)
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
    const host = url.hostname.toLowerCase()
    if (host !== ROOT_DOMAIN && !host.endsWith(`.${ROOT_DOMAIN}`)) return customHostRequest(request, env, ctx, url, host)
    if (host === ROOT_DOMAIN) return fetch(request)
    const subdomain = host.slice(0, -(ROOT_DOMAIN.length + 1))
    const reserved = RESERVED.has(subdomain) || subdomain.includes('.')
    const isStatic = STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
    // A published app owns every path on its hostname, /favicon.ico and /robots.txt included. The static-path
    // exception only protects the old shared storefront (legacyRequest), whose assets live at one shared origin.
    if (!reserved && SLUG_RE.test(subdomain) && env.ROUTES) {
      const route = await getRoute(env, subdomain)
      if (route) {
        const response = await proxyToApp(request, url, host, route)
        trackVisit(env, ctx, request, response, subdomain, url)
        return response
      }
    }
    return legacyRequest(request, url, host, subdomain)
  },
}

export { classifyDevice, classifySource, getHostRecord, getRoute, hostCache, proxyToApp, routeCache, trackVisit, validateHostRecord, validateRoute }
