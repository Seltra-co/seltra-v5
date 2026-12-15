'use client'

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import QRCode from 'qrcode'
import { X, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Invite link of the Seltra WhatsApp community. NEXT_PUBLIC_WHATSAPP_COMMUNITY_URL overrides it; a missing or
 * placeholder value falls back to the real invite, so the QR code and Join button never point nowhere.
 */
const CONFIGURED_COMMUNITY_URL = process.env.NEXT_PUBLIC_WHATSAPP_COMMUNITY_URL?.trim() ?? ''
export const COMMUNITY_URL = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{16,}$/.test(CONFIGURED_COMMUNITY_URL)
  ? CONFIGURED_COMMUNITY_URL
  : 'https://chat.whatsapp.com/FQRKqui2VYM60FZbXYKIJm'

// AI-generated portraits (no real people), so there is no profile to link to.
const AVATARS = [1, 2, 3, 4, 5].map((n) => ({ imageUrl: `/seltra/community-${n}.webp`, profileUrl: '' }))

/** Overlapping avatar stack (same API shape as Magic UI's AvatarCircles) with a "+N" bubble. */
export function AvatarCircles({ numPeople = 99, avatarUrls = AVATARS, size = 28, faces = 3, overlap = '-space-x-2', linked = false, className }: {
  overlap?: string
  numPeople?: number
  faces?: number
  avatarUrls?: Array<{ imageUrl: string; profileUrl: string }>
  size?: number
  linked?: boolean
  className?: string
}) {
  const shown = avatarUrls.slice(0, faces)
  return (
    <div className={cn('flex rtl:space-x-reverse', overlap, className)}>
      {shown.map((avatar, index) => {
        const image = (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatar.imageUrl}
            alt={`Community member ${index + 1}`}
            width={size}
            height={size}
            loading="lazy"
            style={{ width: size, height: size, transitionDelay: `${index * 40}ms` }}
            className="community-avatar rounded-full border-2 border-[#1d1f1d] bg-[#2a2c2a] object-cover"
          />
        )
        return linked
          ? <a key={avatar.imageUrl} href={avatar.profileUrl} target="_blank" rel="noreferrer" tabIndex={-1} onClick={(event) => event.stopPropagation()}>{image}</a>
          : <span key={avatar.imageUrl}>{image}</span>
      })}
      {numPeople > 0 && (
        <span
          style={{ width: size, height: size }}
          className="community-avatar grid place-items-center rounded-full border-2 border-[#1d1f1d] bg-[#3a3d3a] text-[9px] font-semibold text-white"
        >
          +{numPeople}
        </span>
      )}
    </div>
  )
}

/** Sidebar card. Lifts, glows and fans its avatars out on hover; opens the QR modal. */
export function CommunityCard({ onOpen, title = 'Join the community', subtitle = 'The merchant community' }: { onOpen: () => void; title?: string; subtitle?: string }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      className="community-card group relative flex min-h-14 w-full items-center justify-between gap-2 overflow-hidden rounded-xl py-2 pl-2.5 pr-2 text-left"
    >
      <span className="relative z-10 flex min-w-0 flex-1 flex-col">
        <span className="whitespace-nowrap text-[12.5px] font-medium leading-5 text-white">{title}</span>
        <span className="whitespace-nowrap text-[10.5px] leading-4 text-white/45 transition-colors duration-300 group-hover:text-white/65">{subtitle}</span>
      </span>
      <AvatarCircles size={20} faces={2} numPeople={99} overlap="-space-x-2.5" linked={false} className="relative z-10 shrink-0" />
    </button>
  )
}

/** QR modal: backdrop fades, the panel springs up, its content staggers in, the mark floats above it. */
export function CommunityModal({ open, onClose, onJoined }: { open: boolean; onClose: () => void; onJoined?: () => void }) {
  const [svg, setSvg] = useState('')
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  useEffect(() => {
    if (!open || !COMMUNITY_URL) return
    let cancelled = false
    QRCode.toString(COMMUNITY_URL, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#ffffff', light: '#00000000' } })
      .then((markup) => { if (!cancelled) setSvg(markup) })
      .catch(() => { if (!cancelled) setSvg('') })
    return () => { cancelled = true }
  }, [open])

  const onKey = useCallback((event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }, [onClose])
  useEffect(() => {
    if (!open) return
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onKey])

  if (!open || !mounted) return null
  return createPortal(
    <div
      className="community-backdrop fixed inset-0 z-[90] grid place-items-center bg-black/60 px-4 backdrop-blur-[3px]"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="community-title"
        className="community-panel relative w-full max-w-[430px] overflow-hidden rounded-[22px] border border-white/10 bg-[#222422] px-6 pb-7 pt-9 text-center text-white shadow-[0_30px_90px_rgba(0,0,0,0.55)]"
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/assets/brand/mark.png" alt="" className="community-float absolute -left-10 top-16 h-40 w-40 rotate-[-18deg] opacity-[0.07]" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/assets/brand/mark.png" alt="" className="community-float absolute -right-12 bottom-10 h-44 w-44 rotate-[24deg] opacity-[0.06] [animation-delay:-2s]" />
          <span className="community-spark absolute left-[18%] top-[26%] h-1 w-1 rounded-full bg-emerald-300" />
          <span className="community-spark absolute right-[16%] top-[18%] h-1.5 w-1.5 rounded-full bg-emerald-200 [animation-delay:-1.1s]" />
          <span className="community-spark absolute bottom-[22%] left-[12%] h-1 w-1 rounded-full bg-emerald-300 [animation-delay:-0.6s]" />
        </div>

        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3.5 top-3.5 z-10 grid h-8 w-8 place-items-center rounded-full text-white/50 transition-colors hover:bg-white/10 hover:text-white">
          <X className="h-4 w-4" />
        </button>

        <div className="relative z-10 flex flex-col items-center">
          <h2 id="community-title" className="community-stagger text-[17px] font-medium tracking-tight" style={{ ['--i' as string]: 0 }}>Scan QR code to join community</h2>
          <div className="community-stagger mt-4" style={{ ['--i' as string]: 1 }}>
            <AvatarCircles size={38} numPeople={99} linked={false} />
          </div>

          <div className="community-stagger mt-5 grid h-[210px] w-[210px] place-items-center rounded-3xl bg-[#0b0c0b] p-6 ring-1 ring-white/10" style={{ ['--i' as string]: 2 }}>
            {svg ? (
              <div aria-label="QR code to join the Seltra WhatsApp community" role="img" className="h-full w-full [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
            ) : (
              <p className="text-xs leading-5 text-white/45">{COMMUNITY_URL ? 'Preparing your code…' : 'The community link is not set up yet.'}</p>
            )}
          </div>

          <p className="community-stagger mt-4 text-[13px] text-white/60" style={{ ['--i' as string]: 3 }}>OR</p>

          {COMMUNITY_URL ? (
            <a
              href={COMMUNITY_URL}
              target="_blank"
              rel="noreferrer"
              onClick={() => onJoined?.()}
              className="community-stagger group/join mt-3 inline-flex w-full max-w-[290px] items-center justify-center gap-2.5 rounded-full border border-white/15 bg-white/[0.04] px-5 py-3 text-sm font-medium text-white transition-[background-color,border-color,transform] duration-300 hover:-translate-y-0.5 hover:border-emerald-300/50 hover:bg-white/[0.08] active:translate-y-0"
              style={{ ['--i' as string]: 4 }}
            >
              Click to join community
              <span className="grid h-6 w-6 place-items-center rounded-full bg-[#25d366] text-white transition-transform duration-500 group-hover/join:rotate-[360deg]">
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.18-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.24 8.23Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.16.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.15.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.4-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.1-.22-.16-.47-.28Z" /></svg>
              </span>
            </a>
          ) : null}
          {COMMUNITY_URL && onJoined ? (
            <button type="button" onClick={() => { onJoined(); onClose() }} className="community-stagger mt-3 text-xs text-white/50 underline-offset-4 hover:text-white hover:underline" style={{ ['--i' as string]: 5 }}>
              Scanned the code? I’ve joined
            </button>
          ) : null}
        </div>
      </section>
    </div>,
    document.body,
  )
}

/**
 * The sidebar card a merchant sees once they have joined the community: Upgrade to Pro on Free, and on Pro an
 * invitation to the Pro perk most merchants have not used yet (their own domain).
 */
export function PerkCard({ kind, title, subtitle, onClick }: { kind: 'upgrade' | 'domain'; title: string; subtitle: string; onClick: () => void }) {
  if (kind === 'domain') {
    // A gradient border and a full-height ".com" tile: the offer reads at a glance, without an icon to decode.
    return (
      <button
        type="button"
        onClick={onClick}
        className="group block w-full rounded-xl bg-gradient-to-br from-emerald-300/80 via-teal-400/35 to-lime-300/70 p-px text-left shadow-[0_8px_24px_-14px_rgba(52,211,153,0.8)] transition-[transform,box-shadow] duration-300 hover:-translate-y-0.5 hover:shadow-[0_12px_30px_-12px_rgba(52,211,153,0.95)]"
      >
        <span className="relative flex min-h-14 items-stretch overflow-hidden rounded-[11px] bg-[#171b18]">
          <span className="flex min-w-0 flex-1 flex-col justify-center py-2 pl-3 pr-2">
            <span className="truncate text-[13px] font-semibold leading-5 text-white">{title}</span>
            <span className="truncate text-[10.5px] leading-4 text-white/55">{subtitle}</span>
          </span>
          <span aria-hidden="true" className="grid w-[58px] shrink-0 place-items-center rounded-l-[22px] bg-gradient-to-br from-emerald-300 via-emerald-400 to-lime-300">
            <span className="text-[15px] font-extrabold tracking-tight text-[#06281a] transition-transform duration-300 group-hover:scale-110">.com</span>
          </span>
          <span className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/4 -skew-x-12 bg-white/15 opacity-0 transition-[left,opacity] duration-700 group-hover:left-[110%] group-hover:opacity-100 motion-reduce:hidden" />
        </span>
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'group relative flex min-h-14 w-full items-center justify-between gap-2 overflow-hidden rounded-xl border py-2 pl-2.5 pr-2 text-left transition-[transform,border-color,background-color] duration-300 hover:-translate-y-0.5',
        'border-rose-400/25 bg-[#211d1e] hover:border-rose-300/45',
      )}
    >
      <span className="relative z-10 flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[12.5px] font-medium leading-5 text-white">{title}</span>
        <span className="truncate text-[10.5px] leading-4 text-white/45 transition-colors duration-300 group-hover:text-white/65">{subtitle}</span>
      </span>
      <span
        aria-hidden="true"
        className="relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-violet-500/25 text-violet-200 ring-1 ring-violet-300/40 transition-transform duration-500 group-hover:rotate-[20deg]"
      >
        <Zap className="h-4 w-4" />
      </span>
    </button>
  )
}
