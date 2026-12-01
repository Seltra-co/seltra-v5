'use client'

import { OPEN_COOKIE_SETTINGS_EVENT } from '@/components/marketing/CookieBanner'

export function CookieSettingsButton() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_COOKIE_SETTINGS_EVENT))}
      className="landing-menu inline-flex h-10 items-center rounded-full bg-white px-5 text-[14px] font-medium text-black transition-colors hover:bg-white/90"
    >
      Open cookie settings
    </button>
  )
}
