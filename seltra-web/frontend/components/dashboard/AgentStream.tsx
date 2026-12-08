'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, Check, ChevronDown, ChevronRight, Copy, MoreHorizontal, Terminal, ThumbsDown, ThumbsUp, Undo2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BlueprintCard, MarkdownText, parseMessage, type CoreBlueprint } from '@/components/dashboard/CoreAgentMessage'
import { ImageViewer } from '@/components/dashboard/ImageViewer'
import { planStream, versionTitle, type RawBlock, type StreamAsset, type StreamItem, type StreamRow } from '@/lib/run-activity/stream-model'

/**
 * The agent's side of the conversation, laid out like Lovable's thread (seltra-v5-agent-activity-ui.md):
 * muted past-tense phase lines, one short narration per phase, a bare image grid, a version card, the final
 * message and its action row. Run furniture (event counts, lanes, to-do lists, "done" cards) is not part of it.
 */

export type StreamMeta = { elapsedSeconds?: number; credits?: number; imageCredits?: number; runId?: string }

const formatElapsed = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`
const formatCredits = (value: number) => value.toFixed(2)

const assetName = (asset: StreamAsset, index: number) => {
  const base = (asset.path || '').split(/[\\/]/).filter(Boolean).at(-1)?.split('?')[0]
  return base && !base.startsWith('data:') ? decodeURIComponent(base) : `image-${index + 1}.png`
}

function ImageGrid({ assets, loadAsset, onAddImageToChat }: { assets: StreamAsset[]; loadAsset?: (path: string) => Promise<string>; onAddImageToChat?: (file: File) => void }) {
  const [images, setImages] = useState<Record<string, string>>({})
  const [failed, setFailed] = useState<string[]>([])
  const [viewing, setViewing] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  const requested = useRef(new Set<string>())
  const mounted = useRef(true)
  const retryTimers = useRef<number[]>([])
  useEffect(() => {
    assets.forEach((asset) => {
      const key = asset.path
      if (!key || requested.current.has(key)) return
      if (key.startsWith('data:')) { setImages((current) => ({ ...current, [key]: key })); requested.current.add(key); return }
      if (!loadAsset) return
      requested.current.add(key)
      // When a chat is reopened the workspace connection is still coming up, so the first loads fail for a moment.
      // Keep the tile shimmering and retry with a growing delay (about a minute in all) before calling it failed.
      const attempt = (n: number) => {
        if (!mounted.current) return
        void loadAsset(key).then((url) => { if (mounted.current) setImages((current) => ({ ...current, [key]: url })) }).catch(() => {
          if (!mounted.current) return
          if (n >= 14) { setFailed((current) => current.includes(key) ? current : [...current, key]); return }
          retryTimers.current.push(window.setTimeout(() => attempt(n + 1), Math.min(800 + n * 700, 5000)))
        })
      }
      attempt(0)
    })
  }, [assets, loadAsset])
  useEffect(() => {
    mounted.current = true
    const timers = retryTimers.current
    return () => { mounted.current = false; timers.forEach((timer) => window.clearTimeout(timer)) }
  }, [])

  // The viewer pages through the images that have loaded, in grid order.
  const ready = assets.map((asset, index) => ({ asset, index })).filter(({ asset }) => images[asset.path])
  const viewerImages = ready.map(({ asset, index }) => ({ url: images[asset.path], name: assetName(asset, index) }))
  const shown = expanded ? assets : assets.slice(0, 6)
  const more = assets.length - 6
  return <div className="my-3 w-full max-w-[788px]" data-testid="image-grid">
    <div className="grid grid-cols-3 gap-2">
      {shown.map((asset, index) => {
        const url = images[asset.path]
        const collapsedLast = !expanded && index === shown.length - 1 && more > 0
        const didFail = !url && (failed.includes(asset.path) || asset.state === 'failed')
        const pending = !url && !didFail
        const open = () => {
          if (collapsedLast) { setExpanded(true); return }
          const at = ready.findIndex((entry) => entry.index === index)
          if (at >= 0) setViewing(at)
        }
        return <button key={`${asset.path}:${index}`} type="button" disabled={!url && !collapsedLast} onClick={open} aria-label={collapsedLast ? `Show ${more + 1} more images` : `Open image ${index + 1} of ${assets.length}`} className="group relative block aspect-square min-w-0 overflow-hidden rounded-lg bg-white/[0.04] outline-none ring-offset-2 transition-transform focus-visible:ring-2 focus-visible:ring-[#22c55e] enabled:hover:scale-[1.015]">
          {didFail ? <span className="absolute inset-0 grid place-items-center px-2 text-center text-[12px] text-white/40">{asset.state === 'failed' ? "Couldn't generate this image" : "Couldn't load this image"}</span> : url ? <img src={url} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-enabled:group-hover:scale-105" /> : pending ? <span className="tile-shimmer" /> : null}
          {collapsedLast && <span className="absolute inset-0 grid place-items-center bg-black/55 text-[15px] font-semibold text-white transition-colors group-hover:bg-black/45">+{more + 1} more</span>}
        </button>
      })}
    </div>
    {expanded && assets.length > 6 && <button type="button" onClick={() => setExpanded(false)} className="mt-2 text-[13px] text-white/45 hover:text-white/75">Show fewer</button>}
    {viewing !== null && viewerImages.length > 0 && <ImageViewer images={viewerImages} index={Math.min(viewing, viewerImages.length - 1)} onIndex={setViewing} onClose={() => setViewing(null)} onAddToChat={onAddImageToChat} />}
  </div>
}

function RowList({ rows, thoughts }: { rows: StreamRow[]; thoughts: number }) {
  return <div className="mt-1 space-y-0.5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-1.5" data-testid="phase-details">
    {thoughts > 0 && <p className="px-2 py-1 text-[13px] text-white/40">Thought</p>}
    {rows.map((row, index) => <details key={`${row.id}-${index}`} className="group min-w-0">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-lg px-2 py-1.5 text-[14px] text-white/80 hover:bg-white/[0.04]">
        <Terminal className="h-3.5 w-3.5 shrink-0 text-white/40" />
        <span className="min-w-0 flex-1 truncate">{row.title}{row.count > 1 ? <span className="text-white/35"> · {row.count}</span> : null}</span>
        {row.state === 'running' ? <span className="text-xs text-white/35">Running</span> : null}
        {row.raw ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-white/35 transition-transform group-open:rotate-180" /> : null}
      </summary>
      {row.raw ? <pre className="mx-2 mb-1.5 mt-1 max-h-60 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words rounded-md bg-black/30 px-2.5 py-2 font-mono text-[11.5px] leading-[1.5] text-white/60">{row.raw}</pre> : null}
    </details>)}
    {rows.length === 0 && thoughts === 0 && <p className="px-2 py-1.5 text-[13px] text-white/35">No further detail.</p>}
  </div>
}

function PhaseLine({ item, open, onToggle }: { item: Extract<StreamItem, { kind: 'phase' }>; open: boolean; onToggle: () => void }) {
  const expandable = item.rows.length > 0 || item.thoughts > 0
  return <div className="my-3 min-w-0">
    <button type="button" onClick={expandable ? onToggle : undefined} aria-expanded={expandable ? open : undefined} className={cn('flex max-w-full items-center gap-1.5 text-left text-[16px] leading-[22px] text-white/40', expandable && 'hover:text-white/65')}>
      <span className="min-w-0 truncate">{item.label}</span>
      {expandable ? <ChevronRight className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-90')} /> : null}
    </button>
    {open && expandable ? <RowList rows={item.rows} thoughts={item.thoughts} /> : null}
  </div>
}

function MetaMenu({ meta, running, messageHref }: { meta?: StreamMeta; running: boolean; messageHref: string }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [tick, setTick] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  useEffect(() => { if (!open || !running) return; const timer = window.setInterval(() => setTick((value) => value + 1), 1000); return () => window.clearInterval(timer) }, [open, running])
  void tick
  const seconds = meta?.elapsedSeconds
  return <div ref={box} className="relative">
    <button type="button" onClick={() => setOpen((value) => !value)} aria-label="More" aria-expanded={open} className="grid h-7 w-7 max-lg:h-9 max-lg:w-9 place-items-center rounded-md text-white/45 hover:bg-white/[0.06] hover:text-white"><MoreHorizontal className="h-4 w-4" /></button>
    {open && <div role="menu" className="absolute bottom-full left-0 z-30 mb-1.5 w-[240px] rounded-xl border border-white/10 bg-[#222522] p-1.5 text-[14px] text-white shadow-xl">
      <button type="button" role="menuitem" onClick={() => { void navigator.clipboard?.writeText(messageHref).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500) }).catch(() => undefined) }} className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06]">Copy message link{copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5 text-white/45" />}</button>
      {typeof seconds === 'number' && seconds > 0 ? <p className="flex items-center justify-between px-2.5 py-2"><span>{running ? 'Working for' : 'Worked for'}</span><span className="text-white/55">{formatElapsed(seconds)}</span></p> : null}
      {typeof meta?.credits === 'number' ? <p className="flex items-center justify-between px-2.5 py-2"><span>Credits used</span><span className="text-white/55">{formatCredits(meta.credits)}</span></p> : null}
      {typeof meta?.imageCredits === 'number' && meta.credits !== undefined ? <p className="flex items-center justify-between px-2.5 py-2"><span>Image generation</span><span className="text-white/55">{meta.imageCredits > 0 ? formatCredits(meta.imageCredits) : 'Included'}</span></p> : null}
    </div>}
  </div>
}

function ActionRow({ text, meta, rating, onRate, onUndo, messageHref }: { text: string; meta?: StreamMeta; rating: 'up' | 'down' | null; onRate: (value: 'up' | 'down' | null) => void; onUndo?: () => void; messageHref: string }) {
  const [copied, setCopied] = useState(false)
  const btn = 'grid h-7 w-7 max-lg:h-9 max-lg:w-9 place-items-center rounded-md text-white/45 hover:bg-white/[0.06] hover:text-white'
  return <div className="my-2 flex items-center gap-1" data-testid="message-actions">
    {onUndo ? <button type="button" onClick={onUndo} aria-label="Undo this change" title="Undo this change" className={btn}><Undo2 className="h-4 w-4" /></button> : null}
    <button type="button" onClick={() => onRate(rating === 'up' ? null : 'up')} aria-label="Good response" aria-pressed={rating === 'up'} className={cn(btn, rating === 'up' && 'text-emerald-300')}><ThumbsUp className="h-4 w-4" /></button>
    <button type="button" onClick={() => onRate(rating === 'down' ? null : 'down')} aria-label="Bad response" aria-pressed={rating === 'down'} className={cn(btn, rating === 'down' && 'text-rose-300')}><ThumbsDown className="h-4 w-4" /></button>
    <button type="button" onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500) }).catch(() => undefined) }} aria-label={copied ? 'Copied' : 'Copy message'} className={btn}>{copied ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}</button>
    <MetaMenu meta={meta} running={false} messageHref={messageHref} />
  </div>
}

function VersionCard({ title, detailsOpen, onDetails, previewing, onPreview }: { title: string; detailsOpen: boolean; onDetails: () => void; previewing: boolean; onPreview?: () => void }) {
  return <section className="my-3 w-full max-w-[340px] rounded-xl border border-white/[0.12] bg-white/[0.02] p-2" aria-label="Version">
    <div className="flex items-center justify-between gap-3 px-1.5 pb-1.5 pt-0.5"><span className="min-w-0 truncate text-[15px] font-medium text-white">{title}</span><Bookmark className="h-3.5 w-3.5 shrink-0 text-white/45" /></div>
    <div className="grid grid-cols-2 gap-1.5">
      <button type="button" onClick={onDetails} aria-expanded={detailsOpen} className="rounded-lg border border-white/[0.14] px-2.5 py-1.5 text-[13px] font-medium text-white hover:bg-white/[0.06]">Details</button>
      <button type="button" disabled={previewing || !onPreview} onClick={onPreview} className={cn('rounded-lg px-2.5 py-1.5 text-[13px] font-medium', previewing ? 'bg-emerald-500/15 text-emerald-300/70' : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30')}>{previewing ? 'Previewing' : 'Preview'}</button>
    </div>
  </section>
}

type Pair = { question: string; answer: string }

/** A questionnaire folds into one muted line once it is answered; opening it shows the answers. */
function AnsweredLine({ pairs }: { pairs: Pair[] }) {
  const [open, setOpen] = useState(false)
  return <div className="my-3 min-w-0">
    <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex items-center gap-1.5 text-[16px] leading-[22px] text-white/40 hover:text-white/65">Answered {pairs.length} {pairs.length === 1 ? 'question' : 'questions'}<ChevronRight className={cn('h-4 w-4 transition-transform', open && 'rotate-90')} /></button>
    {open && <dl className="mt-1 space-y-1.5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-[14px]">{pairs.map((pair, index) => <div key={index}><dt className="text-white/45">{pair.question}</dt><dd className="text-white/85">{pair.answer}</dd></div>)}</dl>}
  </div>
}

function answeredPairs(blocks: RawBlock[]): Pair[] {
  const block = blocks.find((item) => item.kind === 'status' && /answers will guide/i.test(item.title)) as Extract<RawBlock, { kind: 'status' }> | undefined
  if (!block) return []
  return block.content.split(/\n\s*\n/).map((chunk) => { const [question, ...rest] = chunk.split('\n'); return { question: (question ?? '').trim(), answer: rest.join(' ').trim() } }).filter((pair) => pair.question && pair.answer)
}

export function LiveStatusLine({ text, onClick }: { text: string; onClick?: () => void }) {
  // An opaque fade behind the line: text scrolling underneath disappears into it instead of colliding with it.
  return <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 mx-auto w-full max-w-[788px] px-5 pb-1 pt-6" style={{ background: 'linear-gradient(to top, oklch(0.2474 0.002 107) 62%, transparent)' }} data-testid="live-status">
    <button type="button" onClick={onClick} className="pointer-events-auto block w-full min-w-0 text-left" aria-label={`Status: ${text}`}>
      <span key={text} className="status-swap-in block truncate text-[16px] leading-[22px]"><span className="status-shimmer">{text}</span></span>
    </button>
  </div>
}

export function AgentStream({
  content, previewContent, running, awaiting = false, appName, firstBuild, isLatest, previewShowing, meta, messageKey,
  blueprint, blueprintApproved = false, onBlueprintApprove, onBlueprintNameChange, approvalError, onOpenPreview,
  loadAsset, rating = null, onRate, onUndo, planNote, onAddImageToChat, fromDesign = false,
}: {
  content: string; previewContent?: string; running: boolean; awaiting?: boolean; appName?: string; firstBuild: boolean; isLatest: boolean; previewShowing: boolean; meta?: StreamMeta; messageKey: string
  blueprint?: CoreBlueprint; blueprintApproved?: boolean; onBlueprintApprove?: () => Promise<void>; onBlueprintNameChange?: (name: string) => void; approvalError?: string; onOpenPreview?: () => void
  loadAsset?: (path: string) => Promise<string>; rating?: 'up' | 'down' | null; onRate?: (value: 'up' | 'down' | null) => void; onUndo?: () => void; planNote?: string; onAddImageToChat?: (file: File) => void; fromDesign?: boolean
}) {
  // Images that are still being written into the in-flight step show up as tiles right away.
  const blocks = useMemo(() => {
    const base = parseMessage(content) as RawBlock[]
    if (!previewContent) return base
    const seen = new Set(base.filter((block) => block.kind === 'asset').map((block) => (block as StreamAsset).path || (block as StreamAsset).prompt))
    const extra = (parseMessage(previewContent) as RawBlock[]).filter((block) => block.kind === 'asset' && !seen.has((block as StreamAsset).path || (block as StreamAsset).prompt))
    return extra.length ? [...base, ...extra] : base
  }, [content, previewContent])
  const plan = useMemo(() => planStream(blocks, { running, awaiting, fromDesign }), [blocks, running, awaiting, fromDesign])
  const answered = useMemo(() => answeredPairs(blocks), [blocks])
  const [openPhases, setOpenPhases] = useState<Set<string>>(new Set())
  const [detailsOpen, setDetailsOpen] = useState(false)
  const toggle = (key: string) => setOpenPhases((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const finalIndex = plan.items.findIndex((item) => item.kind === 'final')
  const finalItem = finalIndex >= 0 ? plan.items[finalIndex] as Extract<StreamItem, { kind: 'final' }> : null
  const showVersion = Boolean(finalItem && plan.changedApp)
  const allRows = plan.items.filter((item): item is Extract<StreamItem, { kind: 'phase' }> => item.kind === 'phase')
  const messageHref = typeof window === 'undefined' ? '' : `${window.location.href.split('#')[0]}#${messageKey}`
  const nodes: React.ReactNode[] = []
  plan.items.forEach((item, index) => {
    if (index === finalIndex && showVersion) {
      nodes.push(<VersionCard key="version" title={versionTitle({ appName, firstBuild, firstPhase: plan.firstPhase })} detailsOpen={detailsOpen} onDetails={() => setDetailsOpen((value) => !value)} previewing={isLatest && previewShowing} onPreview={isLatest ? onOpenPreview : undefined} />)
      if (detailsOpen) nodes.push(<div key="version-details" className="mb-3 w-full max-w-[788px] space-y-2" data-testid="version-details">
        {planNote ? <p className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-[13px] leading-5 text-white/60">{planNote}</p> : null}
        {allRows.map((phase) => <div key={phase.key}><p className="px-1 text-[13px] text-white/45">{phase.label}</p><RowList rows={phase.rows} thoughts={phase.thoughts} /></div>)}
        {allRows.length === 0 && !planNote ? <p className="px-1 text-[13px] text-white/40">Nothing more to show for this version.</p> : null}
      </div>)
    }
    if (item.kind === 'narration') nodes.push(<p key={item.key} className="my-3 min-w-0 text-[16px] font-medium leading-[1.6] text-white [overflow-wrap:anywhere]">{item.text}</p>)
    else if (item.kind === 'phase') nodes.push(<PhaseLine key={item.key} item={item} open={openPhases.has(item.key)} onToggle={() => toggle(item.key)} />)
    else if (item.kind === 'images') nodes.push(<ImageGrid key={item.key} assets={item.assets} loadAsset={loadAsset} onAddImageToChat={onAddImageToChat} />)
    else if (item.kind === 'blueprint') nodes.push(blueprint && (onBlueprintApprove || blueprintApproved) && !blueprintApproved ? <BlueprintCard key={item.key} blueprint={blueprint} onApprove={onBlueprintApprove} onNameChange={onBlueprintNameChange ?? (() => undefined)} approvalError={approvalError} approved={false} onOpenPreview={onOpenPreview} /> : null)
    else if (item.kind === 'error') nodes.push(<div key={item.key} role="alert" className="my-3 min-w-0 rounded-xl border border-red-400/25 bg-red-400/[0.06] px-3.5 py-3"><p className="break-words text-sm font-medium text-red-100">{item.title}</p>{item.content.trim() ? <details className="mt-1 text-[13px] text-white/65"><summary className="w-fit cursor-pointer select-none text-xs text-white/50 hover:text-white/80">Show details</summary><pre className="mt-2 max-h-64 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words font-sans">{item.content.trim()}</pre></details> : null}</div>)
    else if (item.kind === 'final') nodes.push(<MarkdownText key={item.key} text={item.text} className="my-3 text-[15px] leading-[1.65] text-white" />)
  })
  // The plan card also shows before any block carries it (the blueprint arrives as state, not always as markup).
  const blueprintShown = plan.items.some((item) => item.kind === 'blueprint')
  const showPlanCard = Boolean(blueprint && !blueprintApproved && onBlueprintApprove && !blueprintShown)
  return <div className="w-full min-w-0 max-w-[788px]" data-message-key={messageKey} id={messageKey}>
    {answered.length > 0 ? <AnsweredLine pairs={answered} /> : null}
    {nodes}
    {showPlanCard && blueprint ? <BlueprintCard blueprint={blueprint} onApprove={onBlueprintApprove} onNameChange={onBlueprintNameChange ?? (() => undefined)} approvalError={approvalError} approved={false} onOpenPreview={onOpenPreview} /> : null}
    {running && isLatest ? <div className="my-1 flex items-center"><MetaMenu meta={meta} running messageHref={messageHref} /></div> : null}
    {finalItem && onRate ? <ActionRow text={finalItem.text} meta={meta} rating={rating} onRate={onRate} onUndo={onUndo} messageHref={messageHref} /> : null}
  </div>
}
