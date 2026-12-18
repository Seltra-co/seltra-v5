'use client'

import { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { creditsLeft, creditsUsed } from '@/lib/credits-view'

type Credits = { used: number; limit: number; balance?: number; held?: number; left?: number; resetsAt: string; period?: 'day' | 'month' }

/** "in 5h 12m" until the reset, or null when the time is unknown or already past. */
export function resetsIn(resetsAt: string | undefined, now: number): string | null {
  const at = resetsAt ? Date.parse(resetsAt) : NaN
  if (!Number.isFinite(at) || at <= now) return null
  const minutes = Math.max(1, Math.ceil((at - now) / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h ${minutes % 60}m`
  return `${Math.round(hours / 24)}d`
}

/**
 * Sidebar card shown when credits run low, styled like the community card. Once they are used up it turns amber,
 * fills its bar, shows how long until they reset, and the whole card opens the upgrade dialog.
 */
export function CreditsLimitCard({ credits, isPro, onUpgrade, tx }: {
  credits: Credits
  isPro: boolean
  onUpgrade: () => void
  tx: (text: string) => string
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const limit = Math.max(credits.limit, 0)
  // The same two numbers every other screen shows: what was spent, and what is left (a running build's hold counts as left).
  const balance = creditsLeft(credits)
  const used = creditsUsed(credits)
  const empty = balance <= 0
  const percent = limit > 0 ? Math.round((used / limit) * 100) : 100
  const wait = resetsIn(credits.resetsAt, now)
  const monthly = credits.period === 'month'
  const format = (value: number) => (Math.round(value * 10) / 10).toLocaleString()

  const title = empty ? tx(monthly ? 'Monthly credits used up' : 'Daily credits used up') : `${format(balance)} ${tx('credits left')}`
  const resetText = wait ? `${tx('Resets in')} ${wait}` : tx(monthly ? 'Resets on the 1st (UTC)' : 'Resets at midnight UTC')

  return (
    <button
      type="button"
      onClick={onUpgrade}
      className={cn('credits-card group relative flex w-full flex-col gap-2 overflow-hidden rounded-xl px-2.5 py-2.5 text-left', empty && 'is-empty')}
      aria-label={`${title}. ${resetText}. ${tx(isPro ? 'Manage Pro' : 'Upgrade to Pro')}`}
    >
      <span className="relative z-10 flex items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block text-[12.5px] font-semibold leading-5 text-white">{title}</span>
          <span className={cn('block text-[10.5px] leading-4', empty ? 'text-amber-100/70' : 'text-white/50')}>{resetText}</span>
        </span>
        <span className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums', empty ? 'bg-amber-400/15 text-amber-200' : 'bg-white/[0.07] text-white/70')}>
          {format(used)}/{format(limit)}
        </span>
      </span>
      <span
        className="relative z-10 block h-1.5 overflow-hidden rounded-full bg-white/10"
        role="progressbar"
        aria-label={tx('Credits used')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span
          className={cn('block h-full rounded-full transition-[width] duration-700 ease-out', empty ? 'credits-bar-full bg-gradient-to-r from-amber-400 via-orange-400 to-rose-400' : 'bg-gradient-to-r from-emerald-500 to-teal-300')}
          style={{ width: `${percent}%` }}
        />
      </span>
      <span className={cn('credits-cta relative z-10 flex items-center justify-between rounded-full py-1 pl-3 pr-1 text-[12px] font-semibold', empty ? 'bg-amber-300 text-[#1d1300]' : 'bg-white/[0.08] text-white')}>
        {tx(isPro ? 'Manage Pro' : empty ? 'Upgrade to keep building' : 'Upgrade to Pro')}
        <span className={cn('grid h-5 w-7 place-items-center rounded-full transition-transform duration-300 group-hover:translate-x-0.5', empty ? 'bg-[#1d1300]/15' : 'bg-[#22c55e] text-white')}>
          <ArrowRight className="h-3 w-3" />
        </span>
      </span>
    </button>
  )
}
