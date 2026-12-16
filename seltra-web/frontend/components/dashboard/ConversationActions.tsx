'use client'

import { useEffect, useState } from 'react'
import { MessageSquare, Trash2 } from 'lucide-react'

/** What the three dots on a conversation open on a phone. Deleting takes a second tap: it cannot be undone. */
export function ConversationActions({ title, onOpen, onDelete, onClose }: {
  title: string
  onOpen: () => void
  onDelete: () => void
  onClose: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const row = 'flex h-12 w-full items-center gap-3 rounded-2xl px-4 text-left text-[15px] active:bg-white/10'

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button type="button" aria-label="Close options" onClick={onClose} className="absolute inset-0 cursor-default bg-black/50" />
      <div role="menu" className="relative m-3 w-full max-w-md rounded-[26px] border border-white/10 bg-[#262826] p-2 text-white shadow-2xl">
        <p className="truncate px-4 py-2 text-[13px] text-white/45">{title}</p>
        <button type="button" role="menuitem" onClick={() => { onClose(); onOpen() }} className={row}><MessageSquare className="h-[18px] w-[18px] text-white/60" />Open</button>
        <button type="button" role="menuitem" onClick={() => { if (!confirming) { setConfirming(true); return } onClose(); onDelete() }} className={`${row} text-[#f78a90]`}>
          <Trash2 className="h-[18px] w-[18px]" />{confirming ? 'Tap again to delete for good' : 'Delete'}
        </button>
      </div>
    </div>
  )
}
