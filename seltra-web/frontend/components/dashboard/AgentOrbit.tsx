'use client'

import { useEffect, useState } from 'react'
import { ThinkingOrb } from 'thinking-orbs'

type AgentOrbitProps = {
  state: 'idle' | 'thinking' | 'tool' | 'waiting' | 'interrupted' | 'error' | 'working' | 'stalled'
  secondsSinceFrame: number
  elapsedSeconds: number
}

export function AgentOrbit({ state, secondsSinceFrame, elapsedSeconds }: AgentOrbitProps) {
  const [reducedMotion, setReducedMotion] = useState(false)
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReducedMotion(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  if (state === 'idle') return null
  const baseLabel = state === 'waiting'
    ? 'Waiting for your approval or answer'
    : state === 'interrupted'
      ? 'Interrupted · checkpoint saved'
      : state === 'error'
        ? 'Run failed'
      : state === 'stalled' && secondsSinceFrame > 20
      ? `No events for ${secondsSinceFrame}s`
      : state === 'tool'
        ? 'Using a tool'
        : state === 'thinking'
          ? 'Thinking'
          : 'Working'
  const elapsed = `${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, '0')}`
  const label = `${baseLabel} · ${elapsed}`

  return (
    <div className="inline-flex items-center gap-2 text-xs" role="status" aria-live="polite">
      {state !== 'stalled' && state !== 'interrupted' && state !== 'error' && (reducedMotion
        ? <span aria-hidden="true" className="inline-flex h-5 w-5 items-center justify-center gap-0.5"><i className="h-1 w-1 rounded-full bg-emerald-300" /><i className="h-1 w-1 rounded-full bg-emerald-300/70" /><i className="h-1 w-1 rounded-full bg-emerald-300/40" /></span>
        : <ThinkingOrb state="working" size={20} theme="auto" paused={state === 'waiting'} aria-hidden="true" />)}
      <span className="text-white/55">{label}</span>
    </div>
  )
}
