// BACKUP of the Worker that was live on *.seltra.co before the v5 router (copied from the Cloudflare editor on 2026-11-24).
// If the v5 router misbehaves: paste this file back into the Worker's editor and Deploy, or use
// Workers & Pages > seltra-subdomain-router > Deployments > (previous version) > Rollback.
export default {
  async fetch(request) {
    const url = new URL(request.url)
    const host = url.hostname.toLowerCase()

    const ROOT_DOMAIN = 'seltra.co'
    const VERCEL_APP = 'seltra-merchant.vercel.app'

    const RESERVED = new Set(['www', 'web', 'api', 'admin', 'app', 'mail', 'send'])

    // Requests that must NEVER get the /store/{slug} prefix — these are
    // shared, path-absolute assets that live at the same location
    // regardless of which store subdomain served the HTML that referenced them.
    const STATIC_PREFIXES = [
      '/_next/',
      '/favicon.ico',
      '/manifest.webmanifest',
      '/robots.txt',
      '/sitemap.xml',
    ]

    if (!host.endsWith(`.${ROOT_DOMAIN}`)) {
      return fetch(request)
    }

    const subdomain = host.slice(0, -(ROOT_DOMAIN.length + 1))
    const isReserved = RESERVED.has(subdomain) || subdomain.includes('.')
    const isStaticAsset = STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))

    const targetPath = (isReserved || isStaticAsset)
      ? url.pathname
      : `/store/${subdomain}${url.pathname === '/' ? '' : url.pathname}`

    const originUrl = `https://${VERCEL_APP}${targetPath}${url.search}`
    const originRequest = new Request(originUrl, request)
    originRequest.headers.set('X-Forwarded-Host', host)

    return fetch(originRequest)
  },
}
