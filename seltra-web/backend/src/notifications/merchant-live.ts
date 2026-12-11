// In-process fan-out of merchant activity (new notification, paid order, status change) to open dashboards.
// Every module creates its own TenantEventsService, so the bus is module-level rather than a Nest provider.
// It carries no data a merchant could not already read, and costs no database reads: the dashboard refetches
// only what changed when an event arrives, instead of polling.

import { EventEmitter } from 'events'

export type MerchantLiveEvent = {
  type: string
  tenantId?: string | null
  /** Small, display-only fields (orderId, amount, currency, customerName). */
  meta?: Record<string, unknown>
  at: string
}

const bus = new EventEmitter()
bus.setMaxListeners(0)

const channel = (userId: string) => `user:${userId}`

export function publishMerchantEvent(userId: string | null | undefined, event: Omit<MerchantLiveEvent, 'at'>) {
  if (!userId) return
  bus.emit(channel(userId), { ...event, at: new Date().toISOString() } satisfies MerchantLiveEvent)
}

export function subscribeMerchantEvents(userId: string, listener: (event: MerchantLiveEvent) => void) {
  bus.on(channel(userId), listener)
  return () => { bus.off(channel(userId), listener) }
}

export function merchantListenerCount(userId: string) {
  return bus.listenerCount(channel(userId))
}

/** Only small scalar fields leave the server. */
export function liveMeta(meta: unknown): Record<string, unknown> | undefined {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return undefined
  const out: Record<string, unknown> = {}
  for (const key of ['orderId', 'amount', 'currency', 'customerName', 'status', 'reference', 'provider']) {
    const value = (meta as Record<string, unknown>)[key]
    if (typeof value === 'string' || typeof value === 'number') out[key] = typeof value === 'string' ? value.slice(0, 200) : value
  }
  return out
}
