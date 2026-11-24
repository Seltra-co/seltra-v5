/**
 * Small stale-while-revalidate cache for dashboard data (store list, notifications, credits).
 *
 * The dashboard used to refetch these on every focus, tab switch and timer, which is what drove the
 * database load on the free tier. Data now loads once per login, paints instantly from this cache on
 * later visits, and is refreshed only when it is older than its TTL or something changed it.
 * Entries are keyed by user id, so a shared browser never shows another account's data.
 */

const PREFIX = 'seltra:cache:'

type Entry<T> = { v: T; at: number }

function storage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

export function cacheKey(name: string, userId: string | undefined): string {
  return `${PREFIX}${name}:${userId || 'anon'}`
}

export function readCache<T>(key: string, maxAgeMs: number): { value: T; fresh: boolean } | null {
  const store = storage()
  if (!store) return null
  try {
    const raw = store.getItem(key)
    if (!raw) return null
    const entry = JSON.parse(raw) as Entry<T>
    if (!entry || typeof entry.at !== 'number' || !('v' in entry)) return null
    return { value: entry.v, fresh: Date.now() - entry.at < maxAgeMs }
  } catch { return null }
}

/** `keepAge` updates the value without making it look freshly fetched (mirrors of in-memory state). */
export function writeCache<T>(key: string, value: T, options: { keepAge?: boolean } = {}): void {
  const store = storage()
  if (!store) return
  try {
    let at = Date.now()
    if (options.keepAge) {
      const previous = JSON.parse(store.getItem(key) ?? 'null') as Entry<T> | null
      if (previous && typeof previous.at === 'number') at = previous.at
    }
    store.setItem(key, JSON.stringify({ v: value, at } satisfies Entry<T>))
  } catch { /* quota or private mode: caching is optional */ }
}

export function dropCache(key: string): void {
  try { storage()?.removeItem(key) } catch { /* ignore */ }
}

/** Remove every cached dashboard entry (sign-out). */
export function clearDashboardCache(): void {
  const store = storage()
  if (!store) return
  try {
    for (let index = store.length - 1; index >= 0; index -= 1) {
      const key = store.key(index)
      if (key?.startsWith(PREFIX)) store.removeItem(key)
    }
  } catch { /* ignore */ }
}

export const STORE_LIST_TTL_MS = 10 * 60_000
export const NOTIFICATIONS_TTL_MS = 15 * 60_000
export const CREDITS_TTL_MS = 5 * 60_000

const inflight = new Map<string, Promise<unknown>>()

/** Share one in-flight request between callers that ask for the same thing at the same time. */
export function dedupe<T>(key: string, run: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined
  if (existing) return existing
  const promise = run().finally(() => { if (inflight.get(key) === promise) inflight.delete(key) })
  inflight.set(key, promise)
  return promise
}
