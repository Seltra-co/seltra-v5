'use client'

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { creditsNotice, type CreditsForNotice } from '@/lib/workbench/credits-notice'
import { resetsIn } from './CreditsLimitCard'

const DISMISSED_KEY = 'seltra:credits-strip-dismissed'

/**
 * The phone's version of the sidebar credits card: one line sitting on top of the message box, where the merchant is
 * about to type. It never covers the screen or takes focus. A low balance can be dismissed until the next reset;
 * a used-up one stays, because nothing can be built until then.
 */
export function CreditsStrip({ credits, isPro, onUpgrade, tx, className }: {
  credits: (CreditsForNotice & { resetsAt: string; period?: 'day' | 'month' }) | null
  isPro: boolean
  onUpgrade: () => void
  tx: (text: string) => string
  className?: string
}) {
  const [now, setNow] = useState(() => Date.now())
  const [dismissed, setDismissed] = useState('')
  useEffect(() => {
    try { setDismissed(window.localStorage.getItem(DISMISSED_KEY) ?? '') } catch { /* Blocked storage only forgets the dismissal. */ }
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const notice = creditsNotice(credits)
  if (!credits || !notice || (notice.kind === 'low' && dismissed === credits.resetsAt)) return null

  const empty = notice.kind === 'empty'
  const monthly = credits.period === 'month' || notice.monthSpent
  const wait = notice.monthSpent ? null : resetsIn(credits.resetsAt, now)
  const title = empty ? tx(monthly ? 'Monthly credits used up' : 'Daily credits used up') : `${notice.left.toLocaleString()} ${tx('credits left')}`
  const reset = wait ? `${tx('resets in')} ${wait}` : tx('resets on the 1st')

  return (
    <div role="status" className={cn('mb-2 flex w-full items-center gap-2 rounded-2xl border py-1.5 pl-3.5 pr-1.5 text-left', empty ? 'border-amber-400/30 bg-[#2a2113] text-amber-100' : 'border-white/10 bg-[#242624] text-white/85', className)}>
      <span className="min-w-0 flex-1 truncate text-[12.5px] leading-5">
        <span className="font-semibold">{title}</span>
        <span className={empty ? 'text-amber-100/70' : 'text-white/50'}> · {reset}</span>
      </span>
      <button type="button" onClick={onUpgrade} className={cn('h-8 shrink-0 rounded-full px-3 text-[12px] font-semibold', empty ? 'bg-amber-300 text-[#1d1300]' : 'bg-white/10 text-white')}>
        {tx(isPro ? 'Manage' : 'Upgrade')}
      </button>
      {!empty && <button type="button" aria-label={tx('Dismiss')} onClick={() => { setDismissed(credits.resetsAt); try { window.localStorage.setItem(DISMISSED_KEY, credits.resetsAt) } catch { /* ignore */ } }} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/45">
        <X className="h-3.5 w-3.5" />
      </button>}
    </div>
  )
}
