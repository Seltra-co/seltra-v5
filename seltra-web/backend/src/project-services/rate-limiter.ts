/** Small in-process sliding-window limiter. Per-instance by design: the DB-backed auth lockouts are the cross-instance control. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>()
  constructor(private readonly limit: number, private readonly windowMs: number, private readonly maxKeys = 20_000) {}

  /** Returns seconds to wait, or 0 when allowed. */
  take(key: string, now = Date.now(), limit = this.limit): number {
    const cutoff = now - this.windowMs
    const recent = (this.hits.get(key) ?? []).filter((at) => at > cutoff)
    if (recent.length >= limit) {
      this.hits.set(key, recent)
      return Math.max(1, Math.ceil((recent[0] + this.windowMs - now) / 1000))
    }
    recent.push(now)
    this.hits.set(key, recent)
    if (this.hits.size > this.maxKeys) this.sweep(cutoff)
    return 0
  }

  private sweep(cutoff: number) {
    for (const [key, times] of this.hits) if (!times.some((at) => at > cutoff)) this.hits.delete(key)
    if (this.hits.size > this.maxKeys) this.hits.clear() // hard cap: never grow unbounded
  }
}
