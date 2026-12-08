'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

type QueueStatus = { queued?: boolean; waitingMs?: number }

/**
 * Shown while a running request is waiting for a free model, so the merchant knows it is in line and not
 * stuck or failed. Asks the builder every few seconds, only while something is running.
 */
export function ModelQueueNotice({ active, check }: { active: boolean; check: () => Promise<QueueStatus | null> }) {
  const [queued, setQueued] = useState(false)
  const checkRef = useRef(check)
  checkRef.current = check

  useEffect(() => {
    if (!active) {
      setQueued(false)
      return
    }
    let stopped = false
    const poll = async () => {
      const status = await checkRef.current().catch(() => null)
      if (!stopped && status) setQueued(Boolean(status.queued))
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 4_000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [active])

  if (!active || !queued) return null
  return (
    <div role="status" className="mb-2 flex items-start gap-2.5 rounded-xl border border-amber-300/30 bg-amber-300/[0.07] px-3 py-2.5 text-[13px] leading-5 text-amber-50">
      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-amber-300 motion-reduce:animate-none" aria-hidden="true" />
      <span>Our models are full right now. We’ll connect you to our best models shortly. Your request is in line and will continue on its own.</span>
    </div>
  )
}
