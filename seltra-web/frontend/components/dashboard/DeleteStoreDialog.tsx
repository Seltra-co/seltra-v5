'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, RotateCw, Trash2 } from 'lucide-react'

type Phase = 'confirm' | 'deleting' | 'failed' | 'done'

/** Retried on its own once before the merchant is asked to retry: a sleeping sandbox or a dropped connection is common. */
export const AUTO_RETRY_DELAY_MS = 2500

/**
 * "Delete this store?" as an alert dialog: two plain choices, no typing. While it works the dialog shows one round
 * loader. If the delete does not go through, the same circle becomes a Retry button, so the merchant is never left
 * guessing. `onDelete` resolves with null when the store is gone, or a message when it is not. It must be safe to
 * call again (the server treats an already-deleted store as done).
 */
export function DeleteStoreDialog({ name, onCancel, onDelete, onDeleted }: {
  name: string
  onCancel: () => void
  onDelete: () => Promise<string | null>
  onDeleted: () => void
}) {
  const [mounted, setMounted] = useState(false)
  const [phase, setPhase] = useState<Phase>('confirm')
  const [message, setMessage] = useState('')
  const cancelRef = useRef<HTMLButtonElement>(null)
  const running = useRef(false)
  const alive = useRef(true)

  useEffect(() => { setMounted(true); alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { if (mounted && phase === 'confirm') window.setTimeout(() => cancelRef.current?.focus(), 30) }, [mounted, phase])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && phase !== 'deleting' && phase !== 'done') onCancel() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [phase, onCancel])

  const run = useCallback(async () => {
    if (running.current) return
    running.current = true
    setPhase('deleting')
    setMessage('')
    try {
      let error = await onDelete()
      if (error && alive.current) {
        await new Promise((resolve) => window.setTimeout(resolve, AUTO_RETRY_DELAY_MS))
        if (alive.current) error = await onDelete()
      }
      if (!alive.current) return
      if (error) { setMessage(error); setPhase('failed'); return }
      setPhase('done')
      window.setTimeout(() => { if (alive.current) onDeleted() }, 700)
    } finally {
      running.current = false
    }
  }, [onDelete, onDeleted])

  if (!mounted) return null
  const busy = phase === 'deleting' || phase === 'done'
  return createPortal(
    <div
      className="fixed inset-0 z-[100] grid place-items-end bg-black/60 backdrop-blur-[2px] sm:place-items-center sm:px-4"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}
    >
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-store-title"
        aria-describedby="delete-store-desc"
        aria-live="polite"
        className="w-full rounded-t-3xl border border-white/10 bg-[#1c1c1c] p-6 text-white shadow-[0_24px_80px_rgba(0,0,0,0.55)] sm:max-w-[400px] sm:rounded-3xl"
      >
        {phase === 'confirm' ? (
          <>
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-red-500/12 text-red-400 ring-1 ring-red-500/25"><Trash2 className="h-6 w-6" /></span>
            <h2 id="delete-store-title" className="mt-4 text-center text-[17px] font-semibold">Delete {name}?</h2>
            <p id="delete-store-desc" className="mt-2 text-center text-[13px] leading-5 text-white/60">
              Its website, products, orders and files are removed for good and the live link stops working. Your account, credits and other stores are not touched. This cannot be undone.
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button ref={cancelRef} type="button" onClick={onCancel}
                className="h-11 rounded-xl bg-white/[0.08] text-[14px] font-medium text-white transition-colors hover:bg-white/[0.13] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40">
                Cancel
              </button>
              <button type="button" onClick={() => void run()}
                className="h-11 rounded-xl bg-red-500 text-[14px] font-semibold text-white transition-colors hover:bg-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300">
                Delete
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center py-2 text-center">
            <div className="relative h-16 w-16">
              {phase === 'failed' ? (
                <button type="button" onClick={() => void run()} aria-label="Retry deleting"
                  className="grid h-16 w-16 place-items-center rounded-full bg-red-500/15 text-red-300 ring-2 ring-red-500/40 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-red-300 active:scale-95">
                  <RotateCw className="h-6 w-6" />
                </button>
              ) : phase === 'done' ? (
                <span className="grid h-16 w-16 place-items-center rounded-full bg-emerald-500/15 text-emerald-300 ring-2 ring-emerald-500/40"><Check className="h-7 w-7" /></span>
              ) : (
                <>
                  <span className="absolute inset-0 rounded-full border-[3px] border-white/10" />
                  <span className="absolute inset-0 animate-spin rounded-full border-[3px] border-transparent border-t-red-400" />
                  <Trash2 className="absolute inset-0 m-auto h-5 w-5 text-white/55" />
                </>
              )}
            </div>
            <h2 id="delete-store-title" className="mt-4 text-[16px] font-semibold">
              {phase === 'failed' ? 'Could not delete yet' : phase === 'done' ? 'Deleted' : `Deleting ${name}`}
            </h2>
            <p id="delete-store-desc" className="mt-1.5 max-w-[300px] text-[13px] leading-5 text-white/60">
              {phase === 'failed'
                ? `${message || 'Something went wrong.'} Nothing else was changed. Tap the circle to try again.`
                : phase === 'done'
                ? 'Your store has been removed.'
                : 'Removing the site and its files. This can take a few seconds if the workspace is asleep.'}
            </p>
            {phase === 'failed' && (
              <button type="button" onClick={onCancel} className="mt-4 h-9 rounded-lg px-4 text-[13px] font-medium text-white/70 hover:bg-white/[0.07] hover:text-white">Close</button>
            )}
          </div>
        )}
      </section>
    </div>,
    document.body,
  )
}
