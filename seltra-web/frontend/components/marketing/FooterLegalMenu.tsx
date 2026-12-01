'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'
import { OPEN_COOKIE_SETTINGS_EVENT } from '@/components/marketing/CookieBanner'

const items = [
  { href: '/aup', label: 'Acceptable Use Policy' },
  { href: '/legal/domain-terms', label: 'Domain Registration Terms' },
  { href: '/legal/report-abuse', label: 'Report Abuse' },
  { href: '/legal/report-security', label: 'Report a Security Concern' },
]

const MENU_WIDTH = 250
const MENU_HEIGHT = 5 * 36 + 12

/**
 * The footer "Legal" menu. The footer panel clips its overflow, so the menu is portalled to <body> and positioned from the
 * button (above it, or below when there is no room). Closes on outside click, Esc, scroll, or choosing an item.
 */
export function FooterLegalMenu() {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const open = pos !== null

  const toggle = () => {
    if (open) { setPos(null); return }
    const rect = buttonRef.current?.getBoundingClientRect()
    if (!rect) return
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - MENU_WIDTH / 2), window.innerWidth - MENU_WIDTH - 8)
    const above = rect.top - MENU_HEIGHT - 10
    setPos({ left, top: above >= 8 ? above : rect.bottom + 10 })
  }

  useEffect(() => {
    if (!open) return
    const close = () => setPos(null)
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) close()
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, { passive: true })
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close)
      window.removeEventListener('resize', close)
    }
  }, [open])

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className="inline-flex items-center gap-1 transition-colors hover:text-white"
      >
        Legal
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && pos && createPortal(
        <div
          ref={menuRef}
          role="menu"
          style={{ left: pos.left, top: pos.top, width: MENU_WIDTH }}
          className="landing-menu fixed z-[90] rounded-2xl border border-white/10 bg-[#1f2420]/95 p-1.5 text-left shadow-[0_24px_60px_rgba(0,0,0,0.45)] backdrop-blur-md"
        >
          {items.map((item) => (
            <Link
              key={item.href}
              role="menuitem"
              href={item.href}
              onClick={() => setPos(null)}
              className="block rounded-xl px-3 py-2 text-[13px] text-white/75 transition-colors hover:bg-white/[0.07] hover:text-white"
            >
              {item.label}
            </Link>
          ))}
          <button
            type="button"
            role="menuitem"
            onClick={() => { setPos(null); window.dispatchEvent(new Event(OPEN_COOKIE_SETTINGS_EVENT)) }}
            className="block w-full rounded-xl px-3 py-2 text-left text-[13px] text-white/75 transition-colors hover:bg-white/[0.07] hover:text-white"
          >
            Cookie Settings
          </button>
        </div>,
        document.body,
      )}
    </>
  )
}
