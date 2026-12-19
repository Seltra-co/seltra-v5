'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, Trash2 } from 'lucide-react'

export type DeleteInvoiceTarget = { number: string; customerName: string; customerEmail: string; total: string; status: string; sentAt?: string | null }

/** What deleting means for this particular invoice, so the merchant knows before agreeing. */
export function deleteInvoiceWarning(invoice: Pick<DeleteInvoiceTarget, 'status' | 'sentAt'>) {
  if (invoice.status === 'paid') return 'It is marked as paid. Deleting it removes the record from your invoices, not the payment itself.'
  if (invoice.sentAt) return 'It was already emailed, so the customer keeps their copy, but its link will stop working.'
  return 'It has not been sent to the customer.'
}

/**
 * "Delete this invoice?" as an alert dialog with two plain choices. Cancel has the focus, so pressing Enter by
 * accident never deletes. `onDelete` resolves with null when the invoice is gone, or a message when it is not.
 */
export function DeleteInvoiceDialog({ invoice, onCancel, onDelete }: {
  invoice: DeleteInvoiceTarget | null
  onCancel: () => void
  onDelete: () => Promise<string | null>
}) {
  const [mounted, setMounted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const cancelRef = useRef<HTMLButtonElement>(null)
  const running = useRef(false)

  useEffect(() => setMounted(true), [])
  useEffect(() => { setBusy(false); setMessage('') }, [invoice])
  useEffect(() => { if (invoice) window.setTimeout(() => cancelRef.current?.focus(), 30) }, [invoice])
  useEffect(() => {
    if (!invoice) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !running.current) onCancel() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [invoice, onCancel])

  if (!mounted || !invoice) return null

  const confirm = async () => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setMessage('')
    try {
      const error = await onDelete()
      if (error) { setMessage(error); setBusy(false) }
    } finally {
      running.current = false
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 px-4 backdrop-blur-sm" onClick={() => { if (!busy) onCancel() }}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-invoice-title"
        aria-describedby="delete-invoice-body"
        className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#1c1c1e] p-5 shadow-[0_20px_60px_rgba(0,0,0,0.5)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-500/15 text-red-400"><Trash2 className="h-4 w-4" /></span>
          <div className="min-w-0">
            <h2 id="delete-invoice-title" className="text-[15px] font-semibold text-white">Delete invoice {invoice.number}?</h2>
            <p id="delete-invoice-body" className="mt-1 text-[13px] leading-relaxed text-white/60">
              {invoice.total} for <span className="text-white/80">{invoice.customerName}</span> ({invoice.customerEmail}). {deleteInvoiceWarning(invoice)} This cannot be undone, and the number {invoice.number} will not be used again.
            </p>
            {message && <p role="alert" className="mt-2 text-[13px] text-red-400">{message}</p>}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button ref={cancelRef} type="button" disabled={busy} onClick={onCancel} className="rounded-full border border-white/15 px-4 py-2 text-sm text-white/80 transition hover:bg-white/10 disabled:opacity-50">Cancel</button>
          <button type="button" disabled={busy} onClick={() => void confirm()} className="inline-flex min-w-[96px] items-center justify-center gap-1.5 rounded-full bg-red-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-600 disabled:opacity-70">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : message ? 'Retry' : 'Delete'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
