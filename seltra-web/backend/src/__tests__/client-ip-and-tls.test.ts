import * as tls from 'node:tls'
import type { Request } from 'express'
import { clientIpKey, resolveClientIp, signClientIp } from '../common/client-ip'
import { preferHybridKeyExchange } from '../common/post-quantum-tls'

const SECRET = 'a-secret-long-enough-for-hmac'
const request = (headers: Record<string, string>, ip = '76.76.21.21') => ({ headers, ip }) as unknown as Request

describe('the visitor address behind the web proxy', () => {
  it('trusts a forwarded address only when the proxy signed it', () => {
    const signed = request({ 'x-seltra-client-ip': '41.66.1.9', 'x-seltra-client-ip-sig': signClientIp('41.66.1.9', SECRET) })
    expect(resolveClientIp(signed, SECRET)).toEqual({ ip: '41.66.1.9', verified: true })
  })

  it('ignores an address a browser made up, or one signed with another key', () => {
    const forged = request({ 'x-seltra-client-ip': '41.66.1.9', 'x-seltra-client-ip-sig': signClientIp('41.66.1.9', 'some-other-secret-value') })
    expect(resolveClientIp(forged, SECRET)).toEqual({ ip: '76.76.21.21', verified: false })
    const unsigned = request({ 'x-seltra-client-ip': '41.66.1.9' })
    expect(resolveClientIp(unsigned, SECRET)).toEqual({ ip: '76.76.21.21', verified: false })
    const swapped = request({ 'x-seltra-client-ip': '41.66.1.10', 'x-seltra-client-ip-sig': signClientIp('41.66.1.9', SECRET) })
    expect(resolveClientIp(swapped, SECRET).verified).toBe(false)
  })

  it('marks an unverified proxy address as shared, so limits treat it as many visitors', () => {
    const previous = process.env.CLIENT_IP_SIGNING_SECRET
    process.env.CLIENT_IP_SIGNING_SECRET = SECRET
    try {
      expect(clientIpKey(request({}))).toBe('shared:76.76.21.21')
      expect(clientIpKey(request({ 'x-seltra-client-ip': '41.66.1.9', 'x-seltra-client-ip-sig': signClientIp('41.66.1.9', SECRET) }))).toBe('41.66.1.9')
    } finally {
      if (previous === undefined) delete process.env.CLIENT_IP_SIGNING_SECRET
      else process.env.CLIENT_IP_SIGNING_SECRET = previous
    }
  })
})

describe('post-quantum key exchange for outbound TLS', () => {
  const original = tls.DEFAULT_ECDH_CURVE
  afterEach(() => { ;(tls as { DEFAULT_ECDH_CURVE: string }).DEFAULT_ECDH_CURVE = original })

  it('puts hybrid X25519 + ML-KEM first and keeps classical groups as the fallback', () => {
    const mode = preferHybridKeyExchange()
    if (Number(process.versions.openssl.split('.')[0]) > 3 || Number(process.versions.openssl.split('.')[1]) >= 5) {
      expect(mode).toBe('hybrid')
      expect(tls.DEFAULT_ECDH_CURVE.split(':')).toEqual(['X25519MLKEM768', 'X25519', 'P-256', 'P-384'])
    } else {
      expect(mode).toBe('classical')
      expect(tls.DEFAULT_ECDH_CURVE).toBe(original)
    }
  })

  it('leaves the defaults alone when the runtime does not know a group', () => {
    expect(preferHybridKeyExchange('NOT-A-REAL-GROUP')).toBe('classical')
    expect(tls.DEFAULT_ECDH_CURVE).toBe(original)
  })
})
