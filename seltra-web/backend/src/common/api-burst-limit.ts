import type { NextFunction, Request, Response } from 'express'
import { clientIpKey, isSharedIpKey } from './client-ip'

/**
 * Per-visitor burst limit for the whole API, the same budget the Cloudflare `api-burst` rule used (100 requests per
 * 10 seconds per address), so the limit holds whether traffic arrives through the web app, the edge, or straight at
 * Render. A key that may stand for many visitors (an unsigned proxy address) gets a larger budget. Service-to-service
 * routes and health checks are authenticated or trivial and stay outside it.
 */
export const API_BURST_WINDOW_MS = 10_000
export const API_BURST_LIMIT = 100
export const API_BURST_SHARED_LIMIT = 2_000
const MAX_KEYS = 50_000

const EXEMPT = [
  /^\/api\/v5\/health(?:\/|$)/,
  /^\/health$/,
  /^\/api\/v5\/internal\//,
  /^\/api\/v5\/runs\/internal\//,
]

type Bucket = { count: number; resetAt: number }

export function createApiBurstLimit(options: { limit?: number; sharedLimit?: number; windowMs?: number; now?: () => number } = {}) {
  const limit = options.limit ?? (Number(process.env.API_BURST_LIMIT) || API_BURST_LIMIT)
  const sharedLimit = options.sharedLimit ?? (Number(process.env.API_BURST_SHARED_LIMIT) || API_BURST_SHARED_LIMIT)
  const windowMs = options.windowMs ?? API_BURST_WINDOW_MS
  const now = options.now ?? Date.now
  const buckets = new Map<string, Bucket>()
  let lastSweep = now()

  function sweep(at: number) {
    if (at - lastSweep < windowMs && buckets.size < MAX_KEYS) return
    lastSweep = at
    for (const [key, bucket] of buckets) if (bucket.resetAt <= at) buckets.delete(key)
    // Still full after expiry: drop the oldest entries rather than grow without bound.
    if (buckets.size >= MAX_KEYS) {
      let excess = buckets.size - MAX_KEYS + 1
      for (const key of buckets.keys()) {
        if (excess-- <= 0) break
        buckets.delete(key)
      }
    }
  }

  return function apiBurstLimit(req: Request, res: Response, next: NextFunction) {
    const path = req.path
    if (!path.startsWith('/api/') || EXEMPT.some((pattern) => pattern.test(path))) return next()
    const at = now()
    sweep(at)
    const key = clientIpKey(req)
    const max = isSharedIpKey(key) ? sharedLimit : limit
    let bucket = buckets.get(key)
    if (!bucket || bucket.resetAt <= at) {
      bucket = { count: 0, resetAt: at + windowMs }
      buckets.set(key, bucket)
    }
    bucket.count += 1
    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - at) / 1000))))
      res.status(429).json({ statusCode: 429, message: 'Too many requests. Please slow down and try again shortly.' })
      return
    }
    next()
  }
}
