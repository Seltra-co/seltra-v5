'use client'

import dynamic from 'next/dynamic'
import { useEffect, useRef, useState, type ComponentType } from 'react'
import type { LottieHandle } from 'lottie-react'
import { NAV_LOTTIE } from '@/lib/lottie/nav-icons.generated'
import { cn } from '@/lib/utils'

// lottie-web is heavy; load it on the client only, and show the plain icon until it is ready.
// LottieLight is the smallest build; our icons use no expressions.
const Lottie = dynamic(() => import('lottie-react').then((module) => module.LottieLight), { ssr: false })

/**
 * A Lottie icon that plays once when its nearest button or link is hovered or focused, then rests on the first
 * frame. Animation data lives in lib/lottie (regenerate with scripts/generate-nav-lottie.mjs); any licensed
 * Lottie JSON can be dropped in with the same key.
 */
export function LottieIcon({ name, fallback: Fallback, className, playOnHover = true }: { name: string; fallback: ComponentType<{ className?: string }>; className?: string; playOnHover?: boolean }) {
  const hostRef = useRef<HTMLSpanElement>(null)
  const lottieRef = useRef<LottieHandle>(null)
  const [ready, setReady] = useState(false)
  // The animation runtime is ~190 KB. It waits until the page has loaded and the browser is idle, so it never competes
  // with the first paint on a slow connection. Until then the plain icon shows.
  const [armed, setArmed] = useState(false)
  const data = NAV_LOTTIE[name]

  useEffect(() => {
    if (!data) return
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }).requestIdleCallback
    const arm = () => { if (idle) idle(() => setArmed(true), { timeout: 4000 }); else window.setTimeout(() => setArmed(true), 1500) }
    if (document.readyState === 'complete') { arm(); return }
    window.addEventListener('load', arm, { once: true })
    return () => window.removeEventListener('load', arm)
  }, [data])

  useEffect(() => {
    const trigger = hostRef.current?.closest('button, a')
    if (!trigger || !data) return
    const play = () => { lottieRef.current?.stop(); lottieRef.current?.play() }
    trigger.addEventListener('mouseenter', play)
    trigger.addEventListener('focus', play)
    return () => {
      trigger.removeEventListener('mouseenter', play)
      trigger.removeEventListener('focus', play)
    }
  }, [data])

  if (!data) return <Fallback className={className} />
  return (
    <span ref={hostRef} className={cn('lottie-icon relative inline-grid shrink-0 place-items-center', className)} aria-hidden="true">
      {!ready && <Fallback className={cn('nav-icon absolute inset-0 h-full w-full')} />}
      {armed && <Lottie
        lottieRef={lottieRef}
        src={data as object}
        autoplay={false}
        loop={false}
        subscriptions={{ ready: () => setReady(true) }}
        className={cn('h-full w-full', !ready && 'opacity-0')}
      />}
    </span>
  )
}
