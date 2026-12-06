'use client'

import { useState } from 'react'
import { Figma, X } from 'lucide-react'
import type { FigmaImportItem } from '@/lib/builder/figma-connect'
import { cn } from '@/lib/utils'

/** The imported design, as the merchant sees it in the composer: a snapshot and its name. */
export function FigmaImportCard({ item, onRemove, tone = 'light' }: { item: Pick<FigmaImportItem, 'fileName' | 'previewUrl'>; onRemove?: () => void; tone?: 'light' | 'dark' }) {
  const [imageFailed, setImageFailed] = useState(false)
  const dark = tone === 'dark'
  return (
    <div className={cn('flex max-w-full items-center gap-3 rounded-xl border p-1.5 pr-2', dark ? 'border-white/10 bg-white/5 text-white' : 'border-black/10 bg-white text-neutral-900 shadow-sm')} data-testid="figma-import-card">
      <div className={cn('relative h-14 w-20 shrink-0 overflow-hidden rounded-lg', dark ? 'bg-white/10' : 'bg-neutral-100')}>
        {item.previewUrl && !imageFailed
          // Figma preview links are temporary S3 URLs on a changing host, so next/image cannot optimise them.
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={item.previewUrl} alt={`Preview of ${item.fileName}`} className="h-full w-full object-cover object-top" onError={() => setImageFailed(true)} />
          : <div className="grid h-full w-full place-items-center"><Figma className="h-5 w-5 text-fuchsia-500" /></div>}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{item.fileName}</p>
        <p className={cn('flex items-center gap-1 text-xs', dark ? 'text-white/55' : 'text-neutral-500')}><Figma className="h-3 w-3" /> Figma design</p>
      </div>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${item.fileName}`} className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-lg', dark ? 'text-white/50 hover:bg-white/10 hover:text-white' : 'text-neutral-400 hover:bg-neutral-100 hover:text-neutral-800')}>
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
