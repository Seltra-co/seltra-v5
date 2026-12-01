'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Cookie } from 'lucide-react'

export const OPEN_COOKIE_SETTINGS_EVENT = 'seltra:open-cookie-settings'
const STORAGE_KEY = 'seltra:cookie-consent'
const CONSENT_COOKIE = 'seltra_consent'
const CONSENT_VERSION = 1

type Consent = { v: number; essential: true; preferences: boolean; analytics: boolean; at: string }

function readConsent(): Consent | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Consent | null
    return parsed && parsed.v === CONSENT_VERSION ? parsed : null
  } catch {
    return null
  }
}

function saveConsent(choice: { preferences: boolean; analytics: boolean }): void {
  const consent: Consent = { v: CONSENT_VERSION, essential: true, ...choice, at: new Date().toISOString() }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(consent)) } catch { /* private mode: the banner shows again next visit */ }
  // A first-party cookie records the choice for 12 months (Lax, so it is never sent cross-site).
  try { document.cookie = `${CONSENT_COOKIE}=${choice.analytics ? 'all' : choice.preferences ? 'preferences' : 'essential'}; Max-Age=31536000; Path=/; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}` } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('seltra:cookie-consent', { detail: consent }))
}

function Toggle({ on, onChange, disabled, label }: { on: boolean; onChange?: (value: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange?.(!on)}
      className={`relative h-[22px] w-10 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ade80]/60 disabled:cursor-not-allowed disabled:opacity-60 ${on ? 'bg-[#22c55e]' : 'bg-white/20'}`}
    >
      <span className={`absolute top-[3px] h-4 w-4 rounded-full bg-white transition-all ${on ? 'left-[21px]' : 'left-[3px]'}`} />
    </button>
  )
}

/**
 * First-visit cookie notice. Seltra only sets essential storage by default; anything optional waits for a choice.
 * "Cookie Settings" in the footer Legal menu reopens it.
 */
export function CookieBanner() {
  const [open, setOpen] = useState(false)
  const [customizing, setCustomizing] = useState(false)
  const [preferences, setPreferences] = useState(false)
  const [analytics, setAnalytics] = useState(false)

  useEffect(() => {
    const existing = readConsent()
    if (!existing) { setOpen(true); return }
    setPreferences(existing.preferences)
    setAnalytics(existing.analytics)
  }, [])

  useEffect(() => {
    const reopen = () => {
      const existing = readConsent()
      setPreferences(existing?.preferences ?? false)
      setAnalytics(existing?.analytics ?? false)
      setCustomizing(true)
      setOpen(true)
    }
    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen)
    return () => window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen)
  }, [])

  const decide = useCallback((choice: { preferences: boolean; analytics: boolean }) => {
    saveConsent(choice)
    setPreferences(choice.preferences)
    setAnalytics(choice.analytics)
    setOpen(false)
    setCustomizing(false)
  }, [])

  if (!open) return null
  return (
    <div
      role="dialog"
      aria-live="polite"
      aria-label="Cookie preferences"
      className="cookie-banner landing-menu fixed inset-x-3 bottom-3 z-[80] mx-auto w-auto max-w-[560px] rounded-2xl border border-white/10 bg-[#1b1f1c]/95 p-5 text-white shadow-[0_24px_70px_rgba(0,0,0,0.5)] backdrop-blur-md sm:inset-x-auto sm:bottom-5 sm:left-5 sm:mx-0"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#22c55e]/15 text-[#4ade80]"><Cookie className="h-4 w-4" /></span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">Your privacy, your choice</h2>
          <p className="mt-1 text-[13px] leading-[1.55] text-white/65">
            Seltra uses essential cookies to keep you signed in and your stores safe. With your permission we also use optional cookies to remember your settings and understand how Seltra is used. Read our{' '}
            <Link href="/cookies" className="text-[#4ade80] underline-offset-2 hover:underline">Cookie Policy</Link> and{' '}
            <Link href="/privacy" className="text-[#4ade80] underline-offset-2 hover:underline">Privacy Policy</Link>.
          </p>
        </div>
      </div>

      {customizing && (
        <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
          <div className="flex items-center justify-between gap-4">
            <div><p className="text-[13px] font-medium">Essential</p><p className="text-[12px] text-white/50">Sign-in, security and fraud prevention. Always on.</p></div>
            <Toggle on disabled label="Essential cookies (always on)" />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div><p className="text-[13px] font-medium">Preferences</p><p className="text-[12px] text-white/50">Remembers your language, theme and layout choices.</p></div>
            <Toggle on={preferences} onChange={setPreferences} label="Preference cookies" />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div><p className="text-[13px] font-medium">Analytics</p><p className="text-[12px] text-white/50">Helps us see which pages and features are useful.</p></div>
            <Toggle on={analytics} onChange={setAnalytics} label="Analytics cookies" />
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {customizing ? (
          <button type="button" onClick={() => decide({ preferences, analytics })} className="h-9 rounded-full bg-white px-4 text-[13px] font-medium text-black transition-colors hover:bg-white/90">
            Save choices
          </button>
        ) : (
          <button type="button" onClick={() => setCustomizing(true)} className="h-9 rounded-full px-3 text-[13px] font-medium text-white/70 transition-colors hover:bg-white/[0.07] hover:text-white">
            Customize
          </button>
        )}
        <button type="button" onClick={() => decide({ preferences: false, analytics: false })} className="h-9 rounded-full border border-white/15 px-4 text-[13px] font-medium text-white/85 transition-colors hover:bg-white/[0.07]">
          Reject non-essential
        </button>
        {!customizing && (
          <button type="button" onClick={() => decide({ preferences: true, analytics: true })} className="h-9 rounded-full bg-white px-4 text-[13px] font-medium text-black transition-colors hover:bg-white/90">
            Accept all
          </button>
        )}
      </div>
    </div>
  )
}
