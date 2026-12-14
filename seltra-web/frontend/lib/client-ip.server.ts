import { createHmac } from 'node:crypto'
import type { NextRequest } from 'next/server'

const ADDRESS = /^[0-9a-f:.]{2,45}$/i

/**
 * The backend sees this proxy's address for every visitor, so the visitor's own address is forwarded with an HMAC
 * over it (verified in backend/src/common/client-ip.ts). Vercel sets x-real-ip / x-forwarded-for itself, so the
 * value cannot be chosen by the browser. Without a secret nothing is forwarded and the backend treats the proxy
 * address as shared.
 */
export function setSignedClientIp(req: NextRequest, headers: Headers) {
  const secret = process.env.CLIENT_IP_SIGNING_SECRET || process.env.SHOWCASE_REVALIDATE_SECRET || ''
  if (secret.length < 16) return
  const ip = (req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for')?.split(',')[0] || '').trim().toLowerCase()
  if (!ADDRESS.test(ip)) return
  headers.set('x-seltra-client-ip', ip)
  headers.set('x-seltra-client-ip-sig', createHmac('sha256', secret).update(`seltra-client-ip:v1:${ip}`).digest('hex'))
}
