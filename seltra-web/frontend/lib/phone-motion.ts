'use client'

import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

const PHONE_QUERY = '(max-width: 1023px)'
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'

/** True on a phone-width screen. Desktop layouts never animate through these helpers. */
export function isPhone(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches
}

function motionAllowed(): boolean {
  return isPhone() && !window.matchMedia(REDUCED_QUERY).matches
}

export function usePhoneMotion(): boolean {
  // Read at once: a dialog that mounts open must know on its first frame whether to slide in.
  const [allowed, setAllowed] = useState(() => typeof window !== 'undefined' && motionAllowed())
  useEffect(() => {
    const phone = window.matchMedia(PHONE_QUERY)
    const reduced = window.matchMedia(REDUCED_QUERY)
    const sync = () => setAllowed(phone.matches && !reduced.matches)
    sync()
    phone.addEventListener('change', sync)
    reduced.addEventListener('change', sync)
    return () => { phone.removeEventListener('change', sync); reduced.removeEventListener('change', sync) }
  }, [])
  return allowed
}

type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void | Promise<void>) => { finished: Promise<void> } }

/**
 * Runs a screen change as a native-feeling view transition on phones: the old screen fades while the new one slides in
 * (forward from the right, back from the left, fade when neither). Anywhere else, or when the browser cannot, it just
 * runs the update. Safe to call from an effect: the state change happens later, inside the transition callback.
 */
export function phoneTransition(update: () => void, direction: 'forward' | 'back' | 'fade' = 'fade'): void {
  const doc = typeof document === 'undefined' ? undefined : (document as ViewTransitionDocument)
  if (!doc?.startViewTransition || !motionAllowed()) { update(); return }
  const root = doc.documentElement
  root.dataset.phoneNav = direction
  try {
    const transition = doc.startViewTransition(() => { flushSync(update) })
    void transition.finished.finally(() => { if (root.dataset.phoneNav === direction) delete root.dataset.phoneNav })
  } catch {
    update()
  }
}
