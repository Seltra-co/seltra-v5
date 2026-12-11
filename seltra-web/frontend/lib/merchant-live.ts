// One live connection per dashboard tab to /api/v5/notifications/stream (server-sent events over fetch, so the
// Authorization header can be sent). Activity is re-broadcast as a window event that any view can listen to:
//   window.addEventListener(MERCHANT_ACTIVITY_EVENT, (e) => ...)
// After a reconnect a { type: 'resync' } event is sent, so views refetch anything they may have missed.

import { fetchWithSeltraAuth } from './auth-session'
import { parseSseFrames } from './sse'

export const MERCHANT_ACTIVITY_EVENT = 'seltra:merchant-activity'

export type MerchantActivity = {
  type: string
  tenantId?: string | null
  meta?: { orderId?: string; amount?: string | number; currency?: string; customerName?: string; status?: string; reference?: string }
  at?: string
}

/** Activity types that change orders, sales, customers or balances. */
export const ORDER_ACTIVITY = new Set(['payment_received', 'order_placed', 'order_status_updated', 'disbursement_paid', 'resync'])

export function onMerchantActivity(listener: (activity: MerchantActivity) => void) {
  const handler = (event: Event) => listener((event as CustomEvent<MerchantActivity>).detail)
  window.addEventListener(MERCHANT_ACTIVITY_EVENT, handler)
  return () => window.removeEventListener(MERCHANT_ACTIVITY_EVENT, handler)
}

function emit(activity: MerchantActivity) {
  window.dispatchEvent(new CustomEvent<MerchantActivity>(MERCHANT_ACTIVITY_EVENT, { detail: activity }))
}

/** Start the connection; returns a stop function. Safe to call once per tab. */
export function startMerchantLive(): () => void {
  let stopped = false
  let controller: AbortController | null = null
  let failures = 0
  let connectedBefore = false
  let timer: number | undefined

  const schedule = (ms: number) => {
    if (stopped) return
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void connect(), ms)
  }

  const connect = async () => {
    if (stopped) return
    if (!localStorage.getItem('seltra:token') || document.visibilityState === 'hidden') { schedule(15_000); return }
    const current = new AbortController()
    controller = current
    try {
      const response = await fetchWithSeltraAuth('/api/v5/notifications/stream', {
        headers: { Accept: 'text/event-stream' },
        cache: 'no-store',
        signal: current.signal,
      })
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
      failures = 0
      if (connectedBefore) emit({ type: 'resync' })
      connectedBefore = true
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer = parseSseFrames(buffer + decoder.decode(value, { stream: true }), (event, data) => {
          if (event !== 'activity') return
          try { emit(JSON.parse(data) as MerchantActivity) } catch { /* ignore a malformed frame */ }
        })
      }
      if (controller === current) controller = null
      schedule(1_000) // the server closes every ~25 minutes; reconnect with a fresh token
    } catch {
      if (controller === current) controller = null
      if (stopped || current.signal.aborted) return
      failures += 1
      schedule(Math.min(60_000, 2_000 * 2 ** Math.min(failures, 5)))
    }
  }

  const onHidden = () => {
    // Background tabs drop the connection (saves the server a socket); coming back resyncs.
    if (document.visibilityState === 'hidden' && controller) { controller.abort(); controller = null; schedule(60_000) }
    else if (document.visibilityState === 'visible' && !controller) { window.clearTimeout(timer); void connect() }
  }
  document.addEventListener('visibilitychange', onHidden)
  void connect()

  return () => {
    stopped = true
    window.clearTimeout(timer)
    controller?.abort()
    document.removeEventListener('visibilitychange', onHidden)
  }
}
