import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Request } from 'express'

/**
 * Browsers reach this API through the web app's same-origin proxy, so `req.ip` is the proxy's address, which many
 * visitors share. The proxy forwards the visitor's address with an HMAC over it; only a correctly signed address is
 * trusted. Anything else (direct callers, or a proxy without the secret) is keyed by `req.ip` and marked shared, so
 * per-address limits treat it as a crowd rather than a single person.
 */
export const CLIENT_IP_HEADER = 'x-seltra-client-ip'
export const CLIENT_IP_SIGNATURE_HEADER = 'x-seltra-client-ip-sig'

const ADDRESS = /^[0-9a-f:.]{2,45}$/i

export function clientIpSecret() {
  return process.env.CLIENT_IP_SIGNING_SECRET || process.env.SHOWCASE_REVALIDATE_SECRET || ''
}

export function signClientIp(ip: string, secret: string) {
  return createHmac('sha256', secret).update(`seltra-client-ip:v1:${ip}`).digest('hex')
}

function header(req: Request, name: string) {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

export function resolveClientIp(req: Request, secret = clientIpSecret()): { ip: string; verified: boolean } {
  const forwarded = header(req, CLIENT_IP_HEADER)?.trim()
  const signature = header(req, CLIENT_IP_SIGNATURE_HEADER)?.trim()
  if (secret.length >= 16 && forwarded && signature && ADDRESS.test(forwarded) && /^[0-9a-f]{64}$/i.test(signature)) {
    const expected = Buffer.from(signClientIp(forwarded, secret), 'hex')
    const given = Buffer.from(signature, 'hex')
    if (expected.length === given.length && timingSafeEqual(expected, given)) return { ip: forwarded.toLowerCase(), verified: true }
  }
  return { ip: req.ip || 'unknown', verified: false }
}

/** A rate-limit key: a verified visitor address, or `shared:<proxy address>` when it may stand for many visitors. */
export function clientIpKey(req: Request) {
  const { ip, verified } = resolveClientIp(req)
  return verified ? ip : `shared:${ip}`
}

export function isSharedIpKey(key: string) {
  return key.startsWith('shared:')
}
