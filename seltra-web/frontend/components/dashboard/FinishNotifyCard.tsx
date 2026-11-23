'use client'

import { useEffect, useState } from 'react'
import { Bell } from 'lucide-react'
import { dismissFinishNotify, enableFinishNotify, isFinishNotifyDismissed, isFinishNotifyEnabled } from '@/lib/builder/finish-notify'

/** Shown once while a build runs: opt in to a notification (and soft chime) when Seltra finishes. */
export function FinishNotifyCard({ userId }: { userId?: string }) {
  const [visible, setVisible] = useState(false)
  const [note, setNote] = useState('')
  useEffect(() => {
    try { setVisible(!isFinishNotifyEnabled(localStorage, userId) && !isFinishNotifyDismissed(localStorage)) } catch { setVisible(false) }
  }, [userId])
  if (!visible) return null
  const turnOn = async () => {
    const result = await enableFinishNotify(localStorage, userId, { Notification: typeof Notification === 'undefined' ? undefined : Notification })
    if (result === 'enabled') setVisible(false)
    else setNote(result === 'unsupported' ? 'This browser does not support desktop notifications.' : 'Allow notifications in your browser to turn this on.')
  }
  return <section aria-label="Finish notification" className="my-3 w-full max-w-[420px] rounded-2xl border border-white/[0.1] bg-[#202220] px-4 py-3.5">
    <p className="flex items-center gap-2 text-sm font-medium text-white"><Bell className="h-4 w-4 text-emerald-300" />Get notified when Seltra finishes</p>
    <p className="mt-1 text-xs leading-5 text-white/55">Know when your build is ready, with a soft chime. You can change this anytime in Settings.</p>
    {note && <p role="status" className="mt-1.5 text-xs text-amber-200/80">{note}</p>}
    <div className="mt-2.5 flex gap-2">
      <button type="button" onClick={() => { void turnOn() }} className="rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-white/90">Turn on notifications</button>
      <button type="button" onClick={() => { dismissFinishNotify(localStorage); setVisible(false) }} className="rounded-full border border-white/20 px-3.5 py-1.5 text-xs text-white/75 hover:text-white">Not now</button>
    </div>
  </section>
}
