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
  const data = NAV_LOTTIE[name]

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
      <Lottie
        lottieRef={lottieRef}
        src={data as object}
        autoplay={false}
        loop={false}
        subscriptions={{ ready: () => setReady(true) }}
        className={cn('h-full w-full', !ready && 'opacity-0')}
      />
    </span>
  )
}
