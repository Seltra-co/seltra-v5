'use client'

/**
 * Phone-only record of why the dashboard reloaded, for tracking down reloads in the middle of a build. Before the page
 * unloads it notes what was going on (a build running, which screen, any dev-server "full reload" message, the last
 * errors); after the reload it adds the browser's own reason (reload, navigate, back_forward) and logs the pair. In
 * development the record is also written to the Next.js log through /api/dev/reload-log. Nothing personal is kept.
 */

const KEY = 'seltra:reload-diagnostic'
const RELOAD_HINT = /fast refresh|full reload|\[hmr\]|hot update|reloading/i

type Leaving = { at: string; path: string; visibility: string; building: boolean; view: string; devServer: string[]; errors: string[] }

export function installReloadDiagnostic(state: () => { building: boolean; view: string }): () => void {
  if (typeof window === 'undefined' || !window.matchMedia('(max-width: 1023px)').matches) return () => {}

  let previous: Leaving | null = null
  try { previous = JSON.parse(sessionStorage.getItem(KEY) || 'null') as Leaving | null } catch { previous = null }
  sessionStorage.removeItem(KEY)
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  const navigationType = navigation?.type ?? 'unknown'
  if (previous || navigationType === 'reload') {
    const report = { navigationType, path: location.pathname, loadedAt: new Date().toISOString(), before: previous }
    console.info('[reload-diagnostic]', report)
    if (process.env.NODE_ENV === 'development') {
      void fetch('/api/dev/reload-log', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report), keepalive: true }).catch(() => undefined)
    }
  }

  const devServer: string[] = []
  const errors: string[] = []
  const remember = (list: string[], text: string) => { list.push(text.slice(0, 200)); if (list.length > 4) list.shift() }
  const originalWarn = console.warn
  const originalLog = console.log
  const watch = (original: (...args: unknown[]) => void) => (...args: unknown[]) => {
    const text = args.map((arg) => (typeof arg === 'string' ? arg : arg instanceof Error ? arg.message : '')).join(' ')
    if (RELOAD_HINT.test(text)) remember(devServer, text)
    original(...args)
  }
  console.warn = watch(originalWarn)
  console.log = watch(originalLog)
  const onError = (event: ErrorEvent) => remember(errors, event.message || 'error')
  const onRejection = (event: PromiseRejectionEvent) => remember(errors, event.reason instanceof Error ? event.reason.message : String(event.reason))
  const onLeave = () => {
    const now = state()
    const leaving: Leaving = { at: new Date().toISOString(), path: location.pathname, visibility: document.visibilityState, building: now.building, view: now.view, devServer, errors }
    try { sessionStorage.setItem(KEY, JSON.stringify(leaving)) } catch { /* storage full or blocked */ }
  }
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)
  window.addEventListener('pagehide', onLeave)
  return () => {
    if (console.warn !== originalWarn) console.warn = originalWarn
    if (console.log !== originalLog) console.log = originalLog
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRejection)
    window.removeEventListener('pagehide', onLeave)
  }
}
