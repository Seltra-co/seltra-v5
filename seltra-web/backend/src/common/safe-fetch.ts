// Fetching URLs that come from merchants, shoppers or model output. Without these checks a link such as
// http://169.254.169.254/ or http://localhost:3001/internal/... makes our server call itself or the cloud
// provider's private network on the caller's behalf (server-side request forgery).
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export class UnsafeUrlError extends Error {}

const MAX_REDIRECTS = 3

function ipv4Blocked(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number)
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19))
  )
}

function ipv6Blocked(ip: string): boolean {
  const lower = ip.toLowerCase()
  if (lower === '::' || lower === '::1') return true
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
  if (mapped) return ipv4Blocked(mapped[1])
  // The URL parser rewrites [::ffff:127.0.0.1] as [::ffff:7f00:1]: decode that form too.
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower)
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16)
    const lo = parseInt(mappedHex[2], 16)
    return ipv4Blocked(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)
  }
  // Anything else under :: (IPv4-compatible, unspecified) is never a public web server.
  if (lower.startsWith('::')) return true
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(lower) || lower.startsWith('64:ff9b:') || lower.startsWith('2001:db8:')
}

export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip)
  if (family === 4) return ipv4Blocked(ip)
  if (family === 6) return ipv6Blocked(ip)
  return true
}

/** Throws UnsafeUrlError unless the URL is plain http(s) on a default port and every address it resolves to is public. */
export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  let url: URL
  try { url = new URL(raw) } catch { throw new UnsafeUrlError('Not a valid URL') }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new UnsafeUrlError('URL must be http:// or https://')
  if (url.username || url.password) throw new UnsafeUrlError('URL must not contain credentials')
  if (url.port && url.port !== '80' && url.port !== '443') throw new UnsafeUrlError('URL must use the standard port')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new UnsafeUrlError('URL must point to a public website')
  }
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true }).catch(() => [])
  if (!addresses.length) throw new UnsafeUrlError('That address could not be found')
  if (addresses.some(({ address }) => isBlockedAddress(address))) throw new UnsafeUrlError('URL must point to a public website')
  return url
}

/**
 * fetch() for untrusted URLs: public addresses only, every redirect re-checked, at most MAX_REDIRECTS hops.
 * (A DNS answer can still change between our lookup and the connection; pinning the address is listed in
 * docs/security/SECURITY-STATUS.md as follow-up work.)
 */
export async function safeFetch(raw: string, init: RequestInit = {}): Promise<Response> {
  let current = raw
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertPublicHttpUrl(current)
    const response = await fetch(url, { ...init, redirect: 'manual' })
    if (response.status < 300 || response.status >= 400) return response
    const location = response.headers.get('location')
    if (!location) return response
    current = new URL(location, url).toString()
  }
  throw new UnsafeUrlError('Too many redirects')
}

/** Reads at most maxBytes of a response body; throws past the limit instead of buffering an unbounded download. */
export async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > maxBytes) throw new UnsafeUrlError('File is too large')
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) { await reader.cancel().catch(() => undefined); throw new UnsafeUrlError('File is too large') }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks)
}
