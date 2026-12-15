import type { Request, Response } from 'express'
import { createApiBurstLimit } from '../common/api-burst-limit'
import { CLIENT_IP_HEADER, CLIENT_IP_SIGNATURE_HEADER, signClientIp } from '../common/client-ip'

const SECRET = 'test-client-ip-secret-0123456789'

function request(path: string, opts: { ip?: string; visitor?: string } = {}) {
  const headers: Record<string, string> = {}
  if (opts.visitor) {
    headers[CLIENT_IP_HEADER] = opts.visitor
    headers[CLIENT_IP_SIGNATURE_HEADER] = signClientIp(opts.visitor, SECRET)
  }
  return { path, ip: opts.ip ?? '10.0.0.1', headers } as unknown as Request
}

function response() {
  const res = { statusCode: 200, headers: {} as Record<string, string>, body: undefined as unknown } as any
  res.setHeader = (k: string, v: string) => { res.headers[k] = v }
  res.status = (code: number) => { res.statusCode = code; return res }
  res.json = (body: unknown) => { res.body = body; return res }
  return res as Response & { statusCode: number; headers: Record<string, string> }
}

function hit(limiter: ReturnType<typeof createApiBurstLimit>, req: Request) {
  const res = response()
  let passed = false
  limiter(req, res, () => { passed = true })
  return { passed, res }
}

describe('API burst limit', () => {
  const previous = process.env.CLIENT_IP_SIGNING_SECRET
  beforeAll(() => { process.env.CLIENT_IP_SIGNING_SECRET = SECRET })
  afterAll(() => { process.env.CLIENT_IP_SIGNING_SECRET = previous })

  it('blocks a verified visitor after the limit and resets after the window', () => {
    let clock = 0
    const limiter = createApiBurstLimit({ limit: 3, sharedLimit: 10, windowMs: 1000, now: () => clock })
    const req = request('/api/v5/auth/me', { visitor: '203.0.113.7' })
    for (let i = 0; i < 3; i += 1) expect(hit(limiter, req).passed).toBe(true)
    const blocked = hit(limiter, req)
    expect(blocked.passed).toBe(false)
    expect(blocked.res.statusCode).toBe(429)
    expect(blocked.res.headers['Retry-After']).toBe('1')
    clock = 1000
    expect(hit(limiter, req).passed).toBe(true)
  })

  it('keeps visitors behind the same proxy apart', () => {
    const limiter = createApiBurstLimit({ limit: 1, sharedLimit: 10, now: () => 0 })
    expect(hit(limiter, request('/api/v5/x', { visitor: '203.0.113.1' })).passed).toBe(true)
    expect(hit(limiter, request('/api/v5/x', { visitor: '203.0.113.2' })).passed).toBe(true)
    expect(hit(limiter, request('/api/v5/x', { visitor: '203.0.113.1' })).passed).toBe(false)
  })

  it('gives unsigned (shared) addresses the larger budget', () => {
    const limiter = createApiBurstLimit({ limit: 1, sharedLimit: 3, now: () => 0 })
    const req = request('/api/v5/x', { ip: '76.76.21.1' })
    for (let i = 0; i < 3; i += 1) expect(hit(limiter, req).passed).toBe(true)
    expect(hit(limiter, req).passed).toBe(false)
  })

  it('never limits health checks, service routes or non-API paths', () => {
    const limiter = createApiBurstLimit({ limit: 0, sharedLimit: 0, now: () => 0 })
    for (const path of ['/api/v5/health/ready', '/health', '/api/v5/internal/core/ws-ticket/redeem', '/api/v5/runs/internal/abc/events', '/']) {
      expect(hit(limiter, request(path)).passed).toBe(true)
    }
    expect(hit(limiter, request('/api/v5/auth/me')).passed).toBe(false)
  })
})
