'use client'

import { useCallback, useEffect, useState } from 'react'
import { Sparkles, X } from 'lucide-react'
import { fetchWithSeltraAuth } from '@/lib/auth-session'

type UpdateNotice = { id: string; kind: string; tenantId: string; appName: string; title: string; body: string }

const REFRESH_MS = 30_000

/**
 * Platform updates that reach a live store only after the merchant publishes (for example Seltra Payments).
 * Stays until the merchant closes it; disappears by itself once the store has been published.
 */
export function UpdateNoticeBanner() {
  const [notices, setNotices] = useState<UpdateNotice[]>([])
  // Centre over the main panel, not the whole window: start after the sidebar (open, collapsed or hidden).
  const [left, setLeft] = useState(0)

  const load = useCallback(async () => {
    if (!localStorage.getItem('seltra:token')) return
    try {
      const response = await fetchWithSeltraAuth('/api/v5/notifications/updates')
      if (!response.ok) return
      const data = (await response.json()) as unknown
      if (Array.isArray(data)) setNotices(data as UpdateNotice[])
    } catch {
      // Offline or signed out: keep whatever is showing.
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), REFRESH_MS)
    const onFocus = () => void load()
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [load])

  useEffect(() => {
    if (!notices.length) return
    const measure = () => {
      const sidebar = document.querySelector<HTMLElement>('.dash-sidebar')
      const box = sidebar?.getBoundingClientRect()
      setLeft(box && box.width > 0 ? Math.round(box.right) : 0)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    const sidebar = document.querySelector<HTMLElement>('.dash-sidebar')
    if (sidebar) observer.observe(sidebar)
    return () => observer.disconnect()
  }, [notices.length])

  const dismiss = (id: string) => {
    setNotices((current) => current.filter((notice) => notice.id !== id))
    void fetchWithSeltraAuth(`/api/v5/notifications/updates/${encodeURIComponent(id)}/dismiss`, { method: 'POST' }).catch(() => undefined)
  }

  if (!notices.length) return null
  const appCount = new Set(notices.map((notice) => notice.tenantId)).size

  return (
    <div className="pointer-events-none fixed right-0 top-3 z-[60] flex flex-col items-center gap-2 px-3" style={{ left }} data-testid="update-notices">
      {notices.map((notice) => (
        <div
          key={notice.id}
          role="status"
          aria-live="polite"
          className="pointer-events-auto flex w-full max-w-xl items-start gap-3 rounded-xl border border-emerald-200 bg-white/95 px-4 py-3 text-sm text-neutral-800 shadow-lg backdrop-blur dark:border-emerald-900 dark:bg-neutral-900/95 dark:text-neutral-100"
        >
          <Sparkles aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{notice.title}</p>
            <p className="mt-0.5 text-neutral-600 dark:text-neutral-300">
              {notice.body}
              {appCount > 1 ? <span className="font-medium"> ({notice.appName})</span> : null}
            </p>
          </div>
          <button
            type="button"
            onClick={() => dismiss(notice.id)}
            aria-label="Dismiss this update"
            className="-mr-1 rounded-md p-1 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  )
}
