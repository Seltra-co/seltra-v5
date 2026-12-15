'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Loader2, Palette, RefreshCw, Shuffle, Sparkles } from 'lucide-react'
import { DirectionPreview } from './DirectionPreview'
import { photoQueryFor, type DesignDirection, type MerchantContent, type PreviewPhoto } from '@/lib/plan/direction-preview'
import { fetchWithSeltraAuth } from '@/lib/auth-session'
import { anotherTarget, directionsAllowed, explainDirectionsError, isMissingBrief, shouldAutoPropose, visibleDirections, type BriefLike, type DirectionsError } from '@/lib/plan/directions-flow'

type BriefCall = <T>(route: 'get' | 'patch' | 'choose-direction' | 'directions' | 'approve', body: Record<string, unknown>, timeoutMs?: number) => Promise<T>
type Brief = NonNullable<BriefLike>
type Busy = null | 'load' | 'propose' | 'another' | `refine:${string}` | `choose:${string}`

const MODEL_TIMEOUT_MS = 120_000

/**
 * Plan stage 3: two design directions side by side (stacked with a toggle on small screens), each with a live
 * preview drawn from its spec. Choose, refine one, or replace the one not chosen. Existing apps keep their design
 * unless the merchant asks to "Rethink the design".
 */
export function DirectionCards({ appId, briefCall, isNewApp, request, content, onChosen }: {
  appId: number
  briefCall: BriefCall
  isNewApp: boolean
  request: string
  content: MerchantContent
  onChosen?: (direction: DesignDirection) => void
}) {
  const [brief, setBrief] = useState<Brief | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<Busy>('load')
  const [error, setError] = useState<string | null>(null)
  const [rethink, setRethink] = useState(false)
  const [refineFor, setRefineFor] = useState<string | null>(null)
  const [refineText, setRefineText] = useState('')
  const [mobileIndex, setMobileIndex] = useState(0)
  const autoTried = useRef(false)

  const load = useCallback(async () => {
    const result = await briefCall<{ brief: Brief | null }>('get', { appId })
    setBrief(result.brief)
    setLoaded(true)
    return result.brief
  }, [appId, briefCall])

  useEffect(() => {
    let cancelled = false
    setBusy('load')
    // Opening the cards must never greet the merchant with an error: a new app has no plan yet (not found), and a
    // builder that is still connecting gets two quiet retries. The buttons work either way.
    const attempt = async (tries: number): Promise<unknown> => {
      try { return await load() } catch (e) {
        if (cancelled) return null
        if (isMissingBrief(e as DirectionsError)) { setBrief(null); setLoaded(true); return null }
        if (tries < 2) { await new Promise((resolve) => setTimeout(resolve, 2000 * (tries + 1))); return cancelled ? null : attempt(tries + 1) }
        console.warn('[plan] could not load the plan brief', { code: (e as DirectionsError).code, status: (e as DirectionsError).status })
        setLoaded(true)
        return null
      }
    }
    void attempt(0).finally(() => { if (!cancelled) setBusy(null) })
    return () => { cancelled = true }
  }, [load])

  const run = useCallback(async (kind: Busy, call: (version: number) => Promise<{ brief: Brief }>) => {
    setBusy(kind)
    setError(null)
    try {
      const result = await call(brief?.version ?? 0)
      setBrief(result.brief)
      return result.brief
    } catch (caught) {
      const explained = explainDirectionsError(caught as DirectionsError)
      const diagnosis = (caught as { diagnosis?: unknown }).diagnosis
      if (typeof diagnosis === 'string') console.warn('[plan] design directions were unusable', { diagnosis })
      setError(explained.message)
      if (explained.reload) await load().catch(() => null)
      return null
    } finally {
      setBusy(null)
    }
  }, [brief?.version, load])

  const propose = useCallback(() => run('propose', (baseVersion) =>
    briefCall('directions', { appId, baseVersion, action: 'propose', request }, MODEL_TIMEOUT_MS)), [appId, briefCall, request, run])

  // A new app with an idea gets its two directions without an extra click, once.
  useEffect(() => {
    if (!loaded || busy) return
    if (!shouldAutoPropose({ isNewApp, request, brief, alreadyTried: autoTried.current })) return
    autoTried.current = true
    void propose()
  }, [loaded, busy, isNewApp, request, brief, propose])

  const shown = visibleDirections(brief)
  const selectedId = brief?.selectedDirectionId
  const replaceable = anotherTarget(brief)

  if (!loaded) return <Shell><p className="flex items-center gap-2 text-sm text-white/60"><Loader2 className="h-4 w-4 animate-spin" /> Loading the plan…</p></Shell>

  if (!directionsAllowed({ isNewApp, rethinkRequested: rethink, brief })) {
    return (
      <Shell>
        <p className="text-sm text-white/70">This plan keeps your current design.</p>
        <button type="button" onClick={() => { setRethink(true); void propose() }} className="mt-3 inline-flex items-center gap-2 rounded-xl border border-white/15 px-3.5 py-2 text-sm font-medium text-white hover:bg-white/5">
          <Palette className="h-4 w-4 text-emerald-300" /> Rethink the design
        </button>
      </Shell>
    )
  }

  if (!shown.length) {
    return (
      <Shell>
        {busy === 'propose'
          ? <p className="flex items-center gap-2 text-sm text-white/70"><Loader2 className="h-4 w-4 animate-spin" /> Drawing two design directions for you…</p>
          : <button type="button" onClick={() => void propose()} disabled={!request.trim()} className="inline-flex items-center gap-2 rounded-xl bg-[#22c55e] px-4 py-2.5 text-sm font-semibold text-[#07210f] hover:bg-[#4ade80] disabled:opacity-50">
              <Sparkles className="h-4 w-4" /> Show two design directions
            </button>}
        {error && <p role="alert" className="mt-3 text-sm text-amber-300">{error}</p>}
      </Shell>
    )
  }

  return (
    <Shell>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-white">Two design directions</p>
        {shown.length > 1 && (
          <div className="flex rounded-full border border-white/10 p-0.5 sm:hidden" role="tablist" aria-label="Design direction">
            {shown.map((direction, index) => (
              <button key={direction.id} type="button" role="tab" aria-selected={mobileIndex === index} onClick={() => setMobileIndex(index)} className={`rounded-full px-3 py-1 text-xs font-medium ${mobileIndex === index ? 'bg-white text-neutral-900' : 'text-white/60'}`}>
                {direction.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {shown.map((direction, index) => {
          const chosen = direction.id === selectedId
          const refining = busy === `refine:${direction.id}`
          const replacing = busy === 'another' && replaceable?.id === direction.id
          return (
            <article key={direction.id} data-testid="direction-card" className={`${index === mobileIndex ? 'block' : 'hidden'} sm:block rounded-2xl border p-3 ${chosen ? 'border-emerald-400/70 bg-emerald-400/5' : 'border-white/10 bg-white/[0.03]'}`}>
              <div className="relative overflow-hidden rounded-xl border border-white/10">
                <ScaledPreview direction={direction} content={content} />
                {(refining || replacing) && <div className="absolute inset-0 flex items-center justify-center bg-black/50 text-sm text-white"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> {refining ? 'Refining…' : 'Finding another…'}</div>}
              </div>
              <div className="mt-3 flex items-start justify-between gap-2">
                <h3 className="text-[15px] font-semibold text-white">{direction.name}</h3>
                {chosen && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300"><Check className="h-3 w-3" /> Chosen</span>}
              </div>
              <p className="mt-1 text-[13px] leading-snug text-white/70">{direction.rationale}</p>
              <dl className="mt-2 space-y-1 text-[12px] text-white/55">
                <div><dt className="inline font-medium text-white/70">Layout: </dt><dd className="inline">{direction.layout}</dd></div>
                <div><dt className="inline font-medium text-white/70">Navigation: </dt><dd className="inline">{direction.navigation}</dd></div>
              </dl>
              <div className="mt-2 flex items-center gap-2">
                {Object.entries(direction.palette).map(([name, colour]) => <span key={name} title={`${name} ${colour}`} className="h-4 w-4 rounded-full border border-white/20" style={{ background: colour }} />)}
                <span className="ml-1 truncate text-[11px] text-white/50">{direction.typography.display} / {direction.typography.body}</span>
              </div>
              {refineFor === direction.id ? (
                <form className="mt-3 flex gap-2" onSubmit={(event) => {
                  event.preventDefault()
                  const instruction = refineText.trim()
                  if (!instruction) return
                  setRefineFor(null); setRefineText('')
                  void run(`refine:${direction.id}`, (baseVersion) => briefCall('directions', { appId, baseVersion, action: 'refine', directionId: direction.id, instruction, request }, MODEL_TIMEOUT_MS))
                }}>
                  <input autoFocus value={refineText} onChange={(event) => setRefineText(event.target.value.slice(0, 300))} placeholder="e.g. warmer colours, bigger buttons" className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/20 px-3 py-1.5 text-sm text-white placeholder:text-white/35 focus:border-emerald-400/60 focus:outline-none" />
                  <button type="submit" className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-neutral-900">Refine</button>
                </form>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={Boolean(busy) || chosen} onClick={async () => {
                    const saved = await run(`choose:${direction.id}`, (baseVersion) => briefCall('choose-direction', { appId, baseVersion, directionId: direction.id }))
                    if (saved) onChosen?.(direction)
                  }} className="inline-flex items-center gap-1.5 rounded-lg bg-[#22c55e] px-3 py-1.5 text-sm font-semibold text-[#07210f] hover:bg-[#4ade80] disabled:opacity-50">
                    {busy === `choose:${direction.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} {chosen ? 'Chosen' : 'Choose this'}
                  </button>
                  <button type="button" disabled={Boolean(busy)} onClick={() => setRefineFor(direction.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/85 hover:bg-white/5 disabled:opacity-50">
                    <RefreshCw className="h-3.5 w-3.5" /> Refine…
                  </button>
                </div>
              )}
            </article>
          )
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" disabled={Boolean(busy) || !replaceable} onClick={() => replaceable && void run('another', (baseVersion) => briefCall('directions', { appId, baseVersion, action: 'another', directionId: replaceable.id, request }, MODEL_TIMEOUT_MS))} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/85 hover:bg-white/5 disabled:opacity-40">
          {busy === 'another' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Shuffle className="h-3.5 w-3.5" />} Show me another
        </button>
        {!replaceable && <span className="text-xs text-white/45">Choose the one to keep, then ask for another.</span>}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-amber-300">{error}</p>}
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return <section aria-label="Design directions" className="mt-4 rounded-2xl border border-white/10 bg-[#1b1e1c] p-3 sm:p-4">{children}</section>
}

const photoRequests = new Map<string, Promise<PreviewPhoto[]>>()

/** Real photos for a direction's mood, one request per query per page load; none on failure. */
function previewPhotos(query: string): Promise<PreviewPhoto[]> {
  const key = query.toLowerCase()
  let request = photoRequests.get(key)
  if (!request) {
    request = fetchWithSeltraAuth(`/api/v5/builder/preview-photos?q=${encodeURIComponent(query)}&count=10`)
      .then((r) => (r.ok ? r.json() : { photos: [] }))
      .then((body: { photos?: PreviewPhoto[] }) => (Array.isArray(body.photos) ? body.photos : []))
      .catch(() => [])
    request.then((photos) => { if (!photos.length) photoRequests.delete(key) })
    photoRequests.set(key, request)
  }
  return request
}

/** Fills the card's width: measures it and scales the page to fit, with real photos once they arrive. */
function ScaledPreview({ direction, content }: { direction: DesignDirection; content: MerchantContent }) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(320)
  const [photos, setPhotos] = useState<PreviewPhoto[] | undefined>(undefined)
  const query = photoQueryFor(direction, content.storeName)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const update = () => setWidth(Math.max(200, Math.round(node.getBoundingClientRect().width)))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    let live = true
    if (query) void previewPhotos(query).then((found) => { if (live) setPhotos(found) })
    return () => { live = false }
  }, [query])
  const withPhotos = useMemo(() => (photos?.length ? { ...content, photos } : content), [content, photos])
  return <div ref={ref}><DirectionPreview direction={direction} content={withPhotos} width={width} height={Math.round(width * 0.8)} /></div>
}
