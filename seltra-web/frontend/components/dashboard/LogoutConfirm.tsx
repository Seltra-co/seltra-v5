'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle } from 'lucide-react'

/** Confirmation before signing out. Same surface as the Settings dialog; Cancel has focus, Esc cancels. */
export function LogoutConfirm({ open, onCancel, onConfirm, warning }: { open: boolean; onCancel: () => void; onConfirm: () => void; warning?: string }) {
  const [mounted, setMounted] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => setMounted(true), [])
  useEffect(() => { if (open) { setLeaving(false); window.setTimeout(() => cancelRef.current?.focus(), 30) } }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onCancel() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onCancel])

  if (!open || !mounted) return null
  return createPortal(
    <div
      className="logout-backdrop fixed inset-0 z-[100] grid place-items-center bg-black/55 px-4 backdrop-blur-[2px]"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !leaving) onCancel() }}
    >
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="logout-title"
        aria-describedby="logout-desc"
        className="logout-card w-full max-w-[380px] rounded-2xl border border-white/10 bg-[#1c1c1c] p-5 text-white shadow-[0_24px_80px_rgba(0,0,0,0.5)]"
      >
        <h2 id="logout-title" className="text-[15px] font-semibold">Log out of Seltra?</h2>
        <p id="logout-desc" className="mt-1.5 text-[13px] leading-5 text-white/55">
          You will need to sign in again to get back to your stores.
          {warning ? ` ${warning}` : ''}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={leaving}
            className="h-9 rounded-lg px-3.5 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/[0.07] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => { setLeaving(true); onConfirm() }}
            disabled={leaving}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-white px-3.5 text-[13px] font-medium text-black transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 disabled:opacity-70"
          >
            {leaving && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
            {leaving ? 'Logging out' : 'Log out'}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  )
}
