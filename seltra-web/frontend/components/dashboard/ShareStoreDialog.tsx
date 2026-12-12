'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, Share2, X } from 'lucide-react'

/** The store's address, ready to copy or send to customers and social pages. */
export function ShareStoreDialog({ url, storeName, onClose }: { url: string; storeName: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const message = `Shop ${storeName} online: ${url}`
  const targets = [
    { label: 'WhatsApp', href: `https://wa.me/?text=${encodeURIComponent(message)}` },
    { label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}` },
    { label: 'X', href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(message)}` },
  ]
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      // Clipboard access can be blocked: select the address so it can be copied by hand.
      const field = document.getElementById('share-store-url') as HTMLInputElement | null
      field?.select()
      if (!document.execCommand('copy')) return
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2_000)
  }
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/65 p-4 animate-in fade-in duration-150" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-labelledby="share-store-title" onClick={(event) => event.stopPropagation()} className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1b1d1c] p-5 text-white shadow-[0_32px_80px_rgba(0,0,0,.55)] animate-in zoom-in-95 duration-150">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#3ddc84]/15 text-[#3ddc84]"><Share2 className="h-4 w-4" /></span>
            <div>
              <h2 id="share-store-title" className="text-[15px] font-semibold">Share your store link</h2>
              <p className="mt-0.5 text-[12px] text-white/55">Copy it, send it to your customers and post it on your socials.</p>
            </div>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg text-white/55 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
        </div>
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-white/10 bg-[#121312] p-1.5">
          <input id="share-store-url" readOnly value={url} onFocus={(event) => event.target.select()} aria-label="Store link" className="min-w-0 flex-1 bg-transparent px-2.5 text-[13px] text-white outline-none" />
          <button type="button" onClick={() => void copy()} className="inline-flex h-9 flex-shrink-0 items-center gap-1.5 rounded-lg bg-[#1f8f4a] px-3.5 text-[13px] font-medium hover:bg-[#187a3e]">
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {targets.map((target) => (
            <a key={target.label} href={target.href} target="_blank" rel="noopener noreferrer" className="flex-1 rounded-lg border border-white/10 px-3 py-2 text-center text-[13px] text-white/85 transition-colors hover:border-[#3ddc84]/50 hover:bg-white/5">{target.label}</a>
          ))}
          {canShare && <button type="button" onClick={() => void navigator.share({ title: storeName, text: message, url }).catch(() => undefined)} className="flex-1 rounded-lg border border-white/10 px-3 py-2 text-[13px] text-white/85 transition-colors hover:border-[#3ddc84]/50 hover:bg-white/5">More</button>}
        </div>
      </section>
    </div>,
    document.body,
  )
}
