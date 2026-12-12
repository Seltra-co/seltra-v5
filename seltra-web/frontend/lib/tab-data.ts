// Data for the dashboard's pages, kept outside the pages themselves.
//
// A page that is left and opened again (or rebuilt, as happens after visiting the Agent screen, or a full reload)
// paints the last answer immediately. A fresh answer is fetched quietly only when the copy is old, something changed
// (a mutation or a live event), and the screen is touched only if that answer is actually different.

import { useCallback, useEffect, useRef, useState } from 'react'
import { MERCHANT_ACTIVITY_EVENT } from './merchant-live'

const FRESH_MS = 60_000
const STORAGE_PREFIX = 'seltra:tab:'

type Entry = { data: unknown; at: number; json: string }
export type TabFetcher = (path: string) => Promise<{ data: unknown }>

const memory = new Map<string, Entry>()
const inflight = new Map<string, Promise<void>>()
const listeners = new Map<string, Set<() => void>>()
let scope = ''
let generation = 0

const storageKey = (path: string) => `${STORAGE_PREFIX}${scope}:${path}`
const notify = (path: string) => listeners.get(path)?.forEach((listener) => listener())

/** Whose data this is. Switching accounts in one browser tab never shows the other account's numbers. */
export function setTabDataScope(userId: string | undefined) {
  const next = userId || ''
  if (next === scope) return
  scope = next
  memory.clear()
}

function read(path: string): Entry | undefined {
  const held = memory.get(path)
  if (held || !scope || typeof window === 'undefined') return held
  try {
    const raw = window.sessionStorage.getItem(storageKey(path))
    if (!raw) return undefined
    // After a reload the copy is shown at once and always re-checked.
    const entry: Entry = { data: JSON.parse(raw), at: 0, json: raw }
    memory.set(path, entry)
    return entry
  } catch { return undefined }
}

export function writeTabData(path: string, data: unknown) {
  const json = JSON.stringify(data)
  const held = memory.get(path)
  const changed = held?.json !== json
  // Unchanged answers keep the same object, so nothing downstream re-renders.
  memory.set(path, { data: changed ? data : held!.data, at: Date.now(), json })
  if (scope && typeof window !== 'undefined') {
    try { window.sessionStorage.setItem(storageKey(path), json) } catch { /* full or private mode: memory still works */ }
  }
  if (changed) notify(path)
}

/** Applies the merchant's own edit to what is on screen, without waiting for the server's next answer. */
export function updateTabData<T>(path: string | null, change: (current: T) => T) {
  const entry = path ? read(path) : undefined
  if (path && entry) writeTabData(path, change(entry.data as T))
}

/** Every cached answer is shown as before but fetched again the next time it is looked at. */
export function markTabDataStale() {
  generation += 1
  memory.forEach((entry) => { entry.at = 0 })
}

export function clearTabData() {
  memory.clear()
  inflight.clear()
  if (typeof window === 'undefined') return
  try {
    for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = window.sessionStorage.key(index)
      if (key?.startsWith(STORAGE_PREFIX)) window.sessionStorage.removeItem(key)
    }
  } catch { /* ignore */ }
}

export function fetchTabData(path: string, fetcher: TabFetcher): Promise<void> {
  // A change made after a request left means that request's answer may be old, so it is not shared with later callers.
  const key = `${generation}:${scope}:${path}`
  let request = inflight.get(key)
  if (!request) {
    const owner = scope
    const born = generation
    request = fetcher(path)
      .then(({ data }) => {
        if (data === null || data === undefined || owner !== scope) return
        writeTabData(path, data)
        if (born !== generation) memory.get(path)!.at = 0
      })
      .finally(() => { inflight.delete(key) })
    inflight.set(key, request)
  }
  return request
}

/** Loads pages the merchant has not opened yet, one after another, so the first visit is already filled in. */
export async function prefetchTabData(paths: string[], fetcher: TabFetcher, cancelled: () => boolean) {
  for (const path of paths) {
    if (cancelled()) return
    const entry = read(path)
    if (entry && Date.now() - entry.at < FRESH_MS) continue
    await fetchTabData(path, fetcher).catch(() => undefined)
  }
}

if (typeof window !== 'undefined') window.addEventListener(MERCHANT_ACTIVITY_EVENT, markTabDataStale)

/** `tick` increases with live activity and forces a re-check; `path` null means there is nothing to load. */
export function useCachedData<T>(path: string | null, fetcher: TabFetcher, tick = 0): { data: T | null; loading: boolean; reload: () => Promise<void> } {
  const [, setVersion] = useState(0)
  const [failed, setFailed] = useState<string | null>(null)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const lastTick = useRef(tick)
  const data = path ? ((read(path)?.data as T | undefined) ?? null) : null

  useEffect(() => {
    if (!path) return
    const listener = () => setVersion((value) => value + 1)
    const set = listeners.get(path) ?? new Set()
    listeners.set(path, set.add(listener))
    return () => { set.delete(listener) }
  }, [path])

  const run = useCallback(async () => {
    if (!path) return
    await fetchTabData(path, fetcherRef.current).catch(() => undefined)
    if (!read(path)) setFailed(path)
  }, [path])

  useEffect(() => {
    if (!path) return
    const entry = read(path)
    const forced = tick !== lastTick.current
    lastTick.current = tick
    if (!forced && entry && Date.now() - entry.at < FRESH_MS) return
    void run()
  }, [path, tick, run])

  const reload = useCallback(() => { markTabDataStale(); return run() }, [run])
  return { data, loading: Boolean(path) && data === null && failed !== path, reload }
}
