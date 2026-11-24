//keep-alive/keep-alive.service.ts
import { Injectable, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'

@Injectable()
export class KeepAliveService {
  private readonly logger = new Logger(KeepAliveService.name)

  /**
   * Render free tier spins down after 15 minutes of inactivity.
   * We self-ping every 14 minutes so the server never hits that threshold.
   *
   * UptimeRobot monitors /health from outside every 5 minutes —
   * this internal cron is a belt-and-suspenders backup for gaps between pings.
   */
  @Cron('0 */14 * * * *') // every 14 minutes
  async keepAlive() {
    const baseUrl = process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT || 8000}`
    const url = `${baseUrl}/api/v5/health`

    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 8000) // 8s timeout

      const res = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
        headers: { 'x-ping-source': 'seltra-keep-alive' },
      })

      clearTimeout(timeoutId)

      if (res.ok) {
        this.logger.log(`[KeepAlive] ✓ Server is awake — ${url} responded ${res.status}`)
      } else {
        this.logger.warn(`[KeepAlive] ⚠ Unexpected status ${res.status} from ${url}`)
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      this.logger.error(`[KeepAlive] ✗ Ping failed: ${message}`)
    }
  }

  /**
   * The Core gateway runs as its own Render service and spins down after 15 minutes without inbound
   * requests, which would drop sandbox model calls and builder sockets. Ping its health endpoint every
   * 10 minutes (under the threshold, with margin). Production only; set KEEP_CORE_ALIVE=0 to turn it off,
   * for example once Core runs on a plan that does not sleep.
   */
  @Cron('0 */10 * * * *')
  async keepCoreAlive() {
    if (process.env.NODE_ENV !== 'production' || process.env.KEEP_CORE_ALIVE === '0') return
    const base = (process.env.CORE_PUBLIC_URL ?? '').trim().replace(/\/+$/, '')
    if (!/^https:\/\//i.test(base)) return
    const url = `${base}/healthz`
    try {
      const controller = new AbortController()
      // A sleeping instance needs a while to wake, so allow far longer than the Backend's own ping.
      const timeoutId = setTimeout(() => controller.abort(), 90_000)
      const res = await fetch(url, { method: 'GET', signal: controller.signal, headers: { 'x-ping-source': 'seltra-keep-alive' } })
      clearTimeout(timeoutId)
      if (res.ok) this.logger.log(`[KeepAlive] ✓ Core is awake — responded ${res.status}`)
      else this.logger.warn(`[KeepAlive] ⚠ Core health check returned ${res.status}`)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      this.logger.error(`[KeepAlive] ✗ Core ping failed: ${message}`)
    }
  }
}
