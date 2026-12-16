'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { LifeBuoy, LogOut, Settings, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'
import { creditsNotice, type CreditsForNotice } from '@/lib/workbench/credits-notice'
import { resetsIn } from './CreditsLimitCard'

export type AccountCredits = CreditsForNotice & { resetsAt: string; period?: 'day' | 'month' }

/** The dashboard provides this once, so every place that shows the profile button shows the same credits. */
export const AccountMenuContext = createContext<{ credits: AccountCredits | null; isPro: boolean; onUpgrade: () => void } | null>(null)

const oneDecimal = (value: number) => (Math.round(value * 10) / 10).toLocaleString()

/**
 * The phone's profile menu: a frosted card that floats just below the profile button. Who you are, what you have
 * left to build with, then the account actions.
 */
export function AccountMenu({ name, email, avatar, onOpenSettings, onOpenHelp, onSignOut, onClose, tx }: {
  name: string
  email: string
  avatar: ReactNode
  onOpenSettings: () => void
  onOpenHelp: () => void
  onSignOut: () => void
  onClose: () => void
  tx: (text: string) => string
}) {
  const account = useContext(AccountMenuContext)
  const credits = account?.credits ?? null
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => { window.removeEventListener('keydown', onKey); window.clearInterval(timer) }
  }, [onClose])

  const act = (action: () => void) => () => { onClose(); action() }
  const row = 'flex h-11 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] active:bg-white/10'
  // What a running build has set aside is not spent yet, so it still counts as left.
  const left = credits ? Math.max(0, (credits.balance ?? credits.limit - credits.used) + (credits.held ?? 0)) : 0
  const share = credits && credits.limit > 0 ? Math.min(100, Math.round((left / credits.limit) * 100)) : 0
  const state = creditsNotice(credits)?.kind
  const wait = credits ? resetsIn(credits.resetsAt, now) : null

  return (
    <div role="menu" aria-label={tx('Account menu')} className="account-menu absolute left-0 top-full z-50 mt-3 w-[min(17.5rem,calc(100vw-2rem))] rounded-[26px] p-2 text-white">
      <div className="flex items-center gap-3 px-2.5 py-2">
        {avatar}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold leading-5">{name || tx('Your account')}</span>
          <span className="block truncate text-[12px] leading-4 text-white/55">{email}</span>
        </span>
        <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-white/80">{account?.isPro ? 'Pro' : tx('Free')}</span>
      </div>

      {account && credits && (
        <div className="mt-1 rounded-[20px] bg-white/[0.07] px-3 py-2.5">
          <div className="flex items-center gap-2">
            <Zap className={cn('h-4 w-4 shrink-0', state === 'empty' ? 'text-amber-300' : 'text-emerald-300')} />
            <span className="flex-1 text-[14px] font-medium">{tx('Credits')}</span>
            <span className="text-[14px] font-semibold tabular-nums">{oneDecimal(left)} {tx('left')}</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label={tx('Credits left')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}>
            <span className={cn('block h-full rounded-full', state ? 'bg-amber-300' : 'bg-gradient-to-r from-emerald-500 to-teal-300')} style={{ width: `${share}%` }} />
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px] leading-4 text-white/55">
            <span>{oneDecimal(credits.used)} {tx(credits.period === 'month' ? 'used this month' : 'used today')}</span>
            {wait ? <span>{tx('Resets in')} {wait}</span> : null}
          </div>
          {credits.held ? <p className="mt-1 text-[11.5px] leading-4 text-amber-200/80">{oneDecimal(credits.held)} {tx('of this is set aside for a build still running')}</p> : null}
          {!account.isPro && <button type="button" role="menuitem" onClick={act(account.onUpgrade)} className="mt-2 h-9 w-full rounded-full bg-[#22c55e] text-[13px] font-semibold text-[#06210f] active:bg-[#1eb254]">{tx('Upgrade to Pro')}</button>}
        </div>
      )}

      <div className="mx-3 my-1.5 h-px bg-white/10" />
      <button type="button" role="menuitem" onClick={act(onOpenSettings)} className={row}><Settings className="h-[18px] w-[18px] text-white/60" />{tx('Settings')}</button>
      <button type="button" role="menuitem" onClick={act(onOpenHelp)} className={row}><LifeBuoy className="h-[18px] w-[18px] text-white/60" />{tx('Help')}</button>
      <div className="mx-3 my-1.5 h-px bg-white/10" />
      <button type="button" role="menuitem" onClick={act(onSignOut)} className={cn(row, 'text-[#f78a90]')}><LogOut className="h-[18px] w-[18px]" />{tx('Log out')}</button>
    </div>
  )
}
