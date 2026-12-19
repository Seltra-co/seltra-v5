'use client'

import { Check, Loader2, Send, X } from 'lucide-react'

export type CommerceAction = {
  token: string
  kind: string
  confirmLabel: string
  state?: 'ready' | 'sending' | 'done' | 'cancelled'
  error?: string
}

/**
 * The confirm step for something Seltra will do for the merchant that reaches other people: an invoice, a message
 * to customers. The chat reply above it says exactly what will happen; nothing is sent until this is tapped.
 */
export function CommerceActionCard({ action, onConfirm, onCancel }: { action: CommerceAction; onConfirm: () => void; onCancel: () => void }) {
  const state = action.state ?? 'ready'
  if (state === 'done') return null
  if (state === 'cancelled') return <p className="mt-2 text-[13px] text-white/45">Cancelled. Nothing was sent.</p>
  const sending = state === 'sending'
  return (
    <section className="mt-3 w-full max-w-[520px] rounded-xl border border-white/10 bg-white/[0.04] p-3" aria-label="Confirm before sending" role="group">
      {action.error ? <p className="mb-2 text-[13px] leading-5 text-red-300" role="alert">{action.error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={sending}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-400 px-4 text-sm font-semibold text-[#082012] transition hover:bg-emerald-300 disabled:opacity-60"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : action.error ? <Check className="h-4 w-4" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
          {sending ? 'Sending…' : action.error ? 'Try again' : action.confirmLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={sending}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/15 px-4 text-sm font-medium text-white/80 transition hover:bg-white/[0.06] disabled:opacity-50"
        >
          <X className="h-4 w-4" aria-hidden />
          Cancel
        </button>
      </div>
    </section>
  )
}
