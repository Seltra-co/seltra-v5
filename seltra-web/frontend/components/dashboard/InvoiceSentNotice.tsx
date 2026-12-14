'use client'

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { MailCheck, X } from 'lucide-react'

export type InvoiceSentNoticeData = {
  number: string
  customerEmail: string
  sentAt?: string | null
}

const VISIBLE_MS = 5000

function sentWhen(value?: string | null) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
}

/**
 * A slim notice for "this invoice was already sent": long enough to read, then it closes itself. Hovering or
 * focusing it pauses the countdown; Escape or the close button dismiss it at once.
 */
export function InvoiceSentNotice({ notice, onClose }: { notice: InvoiceSentNoticeData | null; onClose: () => void }) {
  const [paused, setPaused] = useState(false)
  const remaining = useRef(VISIBLE_MS)
  const startedAt = useRef(0)
  const [progressKey, setProgressKey] = useState(0)

  // A new notice starts a fresh countdown.
  useEffect(() => {
    if (!notice) return
    remaining.current = VISIBLE_MS
    setPaused(false)
    setProgressKey((key) => key + 1)
  }, [notice])

  useEffect(() => {
    if (!notice || paused) return
    startedAt.current = Date.now()
    const timer = window.setTimeout(onClose, remaining.current)
    return () => {
      window.clearTimeout(timer)
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt.current))
    }
  }, [notice, paused, onClose])

  useEffect(() => {
    if (!notice) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [notice, onClose])

  const when = sentWhen(notice?.sentAt)

  return (
    <AnimatePresence>
      {notice && (
        <motion.div
          key="invoice-sent-notice"
          className="fixed inset-0 z-[70] flex items-start justify-center bg-black/30 px-4 pt-[18vh] backdrop-blur-[2px]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          onClick={onClose}
        >
          <motion.div
            role="alertdialog"
            aria-live="polite"
            aria-labelledby="invoice-sent-title"
            aria-describedby="invoice-sent-body"
            tabIndex={-1}
            className="relative w-full max-w-sm overflow-hidden rounded-2xl border border-white/10 bg-[#1c1c1e]/95 shadow-[0_20px_60px_rgba(0,0,0,0.45)] outline-none"
            initial={{ opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            onClick={(event) => event.stopPropagation()}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
          >
            <div className="flex items-start gap-3 p-4 pr-11">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#3ddc84]/15 text-[#3ddc84]">
                <MailCheck className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p id="invoice-sent-title" className="text-[14px] font-semibold text-white">Invoice already sent</p>
                <p id="invoice-sent-body" className="mt-0.5 text-[13px] leading-relaxed text-white/60">
                  <span className="font-mono text-white/80">{notice.number}</span> went to{' '}
                  <span className="break-all text-white/80">{notice.customerEmail}</span>{when ? ` on ${when}` : ''}. We didn&apos;t send it again.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="absolute right-2.5 top-2.5 rounded-full p-1.5 text-white/50 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="h-[3px] w-full bg-white/5" aria-hidden="true">
              <style>{'@keyframes seltra-notice-countdown{from{transform:scaleX(1)}to{transform:scaleX(0)}}'}</style>
              <div
                key={progressKey}
                className="h-full origin-left bg-[#3ddc84]"
                style={{ animation: `seltra-notice-countdown ${VISIBLE_MS}ms linear forwards`, animationPlayState: paused ? 'paused' : 'running' }}
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
