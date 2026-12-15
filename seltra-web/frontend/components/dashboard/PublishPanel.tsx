'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ArrowUpRight, ChevronDown, MoreHorizontal, Share2, BookOpen, Check, Eye, ChevronLeft, ChevronRight, Clipboard, ExternalLink, EyeOff, Globe, History, Loader2, Lock, MoreVertical, Pencil, Plus, RotateCcw, Search, ShieldCheck, Sparkles, X, Zap, Users } from 'lucide-react'
import type { StoreData } from '@/components/storefront/StorefrontPreview'
import { translateDashboardText, useDashboardLanguage } from '@/lib/dashboard-locale'

type CoreSession = { coreToken: string }
type Deployment = { id: string; status: string; sourceCommitSha?: string | null; createdAt?: string; liveAt?: string | null; errorCode?: string | null; errorMessage?: string | null; buildLogTail?: string | null; verifiedAt?: string | null; rollbackEligible?: boolean }
type PublishStatus = { enabled: boolean; publicationStatus: string; liveUrl?: string | null; commitSha?: string | null; live?: Deployment | null; current?: Deployment | null; queuePosition?: number; workspaceStatus?: string; persistenceStatus?: string; recent?: Deployment[] }
type HistoryPage = { items: Array<Deployment & { rollbackEligible?: boolean }>; nextCursor?: string | null }
type Appearance = { title: string; description: string; siteName: string; image: string; icon: string }
type Visits = { configured: boolean; unavailable?: boolean; total: number }
type View = 'main' | 'launch' | 'visibility' | 'security' | 'appearance' | 'history' | 'unpublish'
type Props = {
  open: boolean
  store: StoreData
  /** The app the builder is working on, for a project whose list entry was loaded before its first build created it. */
  builderCoreAppId?: number
  isAgentBusy: boolean
  getCoreSession: () => Promise<CoreSession>
  /** Resolves once the builder has finished closing its last run, so the Backend no longer sees an active build. */
  beforePublish?: () => Promise<void>
  onClose: () => void
  onFixWithSeltra: (logTail: string) => void
  /** Renames the store's subdomain (only offered while the app is not published). Resolves to the saved slug. */
  onRenameSubdomain?: (slug: string) => Promise<string>
  /** Called after a LIVE site's address was changed through Core, so the dashboard's copies of the store follow it. */
  onSlugChanged?: (slug: string) => void
  /** Sends a request to the builder, for the "Ask Seltra to edit" button. */
  onAskSeltra?: (prompt: string) => void
  /** Opens the upgrade dialog. Given only to Free accounts: a custom domain is a Pro feature. */
  onUpgrade?: () => void
  /** Visits to the published site over the last 7 days, for the eye icon. */
  getVisits?: () => Promise<Visits | null>
  /** Opens Settings > Analytics (the full visits view). */
  onOpenAnalytics?: () => void
}

const CORE_URL = (process.env.NEXT_PUBLIC_CORE_URL || '').replace(/\/$/, '')
const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'seltra.co'
const PROMO_KEY = 'seltra:publish:promo-dismissed'
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/
const ACTIVE_STATES = new Set(['QUEUED', 'PREPARING_WORKSPACE', 'SAVING_SOURCE', 'BUILDING', 'VERIFYING', 'ACTIVATING'])
const STAGE_LABELS: Record<string, string> = {
  QUEUED: 'Queued', PREPARING_WORKSPACE: 'Preparing workspace', SAVING_SOURCE: 'Saving source', BUILDING: 'Building and deploying',
  VERIFYING: 'Verifying deployment', ACTIVATING: 'Activating public URL', LIVE: 'Published', FAILED: 'Publish failed',
  SUPERSEDED: 'Replaced by a newer deployment', DISABLED: 'Unpublished',
}
const BUTTON_PRIMARY = 'inline-flex h-10 items-center justify-center gap-2 rounded-full bg-emerald-500 px-5 text-sm font-semibold text-[#082012] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50'
const BUTTON_QUIET = 'inline-flex h-10 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium text-white/80 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50'
const ROW = 'flex w-full items-center gap-3 px-4 py-3.5 text-left text-[15px]'
// Where the launch progress bar sits for each publish stage ([start, end] percent). Inside a stage the bar eases
// toward the end of its band over time, so it keeps moving without ever claiming a stage that has not started.
const STAGE_BANDS: Record<string, [number, number, number]> = {
  // [start %, end %, seconds for the band to be ~63% filled]
  // FINISHING covers the wait for the publish request itself (the source is saved before it answers, ~15 s today).
  FINISHING: [2, 22, 9], QUEUED: [14, 24, 4], PREPARING_WORKSPACE: [18, 28, 5], SAVING_SOURCE: [24, 38, 6],
  BUILDING: [38, 82, 12], VERIFYING: [82, 92, 4], ACTIVATING: [92, 98, 3],
}

// Last status seen per app: reopening the panel shows it straight away (then refreshes) instead of flashing "Not published".
const statusCache = new Map<string, PublishStatus>()

export function PublishPanel({ open, store, builderCoreAppId, isAgentBusy, getCoreSession, beforePublish, onClose, onFixWithSeltra, onRenameSubdomain, onSlugChanged, onAskSeltra, getVisits, onOpenAnalytics, onUpgrade }: Props) {
  const language = useDashboardLanguage()
  const tx = (text: string) => translateDashboardText(text, language)
  const stageLabel = (status: string) => tx(STAGE_LABELS[status] || status)
  const coreAppId = store.dashboardApp?.coreAppId ?? store.apps?.[0]?.coreAppId ?? builderCoreAppId
  const [status, setStatus] = useState<PublishStatus | null>(() => (coreAppId ? statusCache.get(String(coreAppId)) ?? null : null))
  const [history, setHistory] = useState<HistoryPage['items']>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [streamConnected, setStreamConnected] = useState(false)
  const [copied, setCopied] = useState(false)
  const [stageMessage, setStageMessage] = useState('')
  const [view, setView] = useState<View>('main')
  const [menuOpen, setMenuOpen] = useState(false)
  const [promoDismissed, setPromoDismissed] = useState(true)
  const [editing, setEditing] = useState(false)
  const [draftSlug, setDraftSlug] = useState('')
  const [slugError, setSlugError] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [appearance, setAppearance] = useState<Appearance | null | undefined>(undefined)
  const [visits, setVisits] = useState<Visits | null>(null)
  // The launch view (Publishing… -> Your website is live). `fromLiveId` is the live deployment before this publish.
  const [launch, setLaunch] = useState<{ phase: 'running' | 'live'; fromLiveId: string | null } | null>(null)
  const [launchDismissed, setLaunchDismissed] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [progressClock, setProgressClock] = useState(() => Date.now())
  const stageEnteredRef = useRef<{ stage: string; at: number }>({ stage: '', at: Date.now() })
  const progressRef = useRef(0)
  const activeDeploymentId = status?.current?.id
  const active = Boolean(status?.current && ACTIVE_STATES.has(status.current.status))
  const published = status?.publicationStatus === 'PUBLISHED'
  // The Backend stops calling a deployment "current" the moment it fails, so the failure is read from the newest
  // attempt instead: it stays visible until a later publish succeeds (or the live version is newer than it).
  const latestAttempt = status?.recent?.[0]
  const lastFailed = !active && latestAttempt?.status === 'FAILED' && (!status?.live?.createdAt || (latestAttempt.createdAt ?? '') > status.live.createdAt) ? latestAttempt : null
  const failed = Boolean(lastFailed)
  const slug = store.slug
  const liveUrl = status?.liveUrl || store.dashboardApp?.publishedUrl || (published ? `https://${slug}.${ROOT_DOMAIN}` : '')
  const address = useMemo(() => {
    const shown = liveUrl ? liveUrl.replace(/^https?:\/\//, '').replace(/\/$/, '') : `${slug}.${ROOT_DOMAIN}`
    const dot = shown.indexOf('.')
    return dot > 0 ? { sub: shown.slice(0, dot), rest: shown.slice(dot) } : { sub: shown, rest: '' }
  }, [liveUrl, slug])
  const sourceSha = status?.live?.sourceCommitSha || status?.current?.sourceCommitSha
  const securityIssue = status?.persistenceStatus === 'DEGRADED'
  // Nothing new to publish: the live version is the newest saved version (and the last attempt did not fail).
  const upToDate = published && !failed && Boolean(status?.live?.sourceCommitSha) && status?.live?.sourceCommitSha === status?.commitSha

  useEffect(() => {
    setStatus(coreAppId ? statusCache.get(String(coreAppId)) ?? null : null); setHistory([]); setError(''); setStageMessage(''); setView('main'); setEditing(false); setAppearance(undefined)
    setLaunch(null); setLaunchDismissed(false); setShareOpen(false)
  }, [coreAppId])

  // Reopening the panel while a publish is running goes straight to the progress view (unless the merchant backed out of it).
  useEffect(() => {
    if (!open || !active || launchDismissed || view !== 'main' || launch) return
    setLaunch({ phase: 'running', fromLiveId: status?.live?.id ?? null })
    setView('launch')
  }, [open, active, launchDismissed, view, launch, status?.live?.id])
  useEffect(() => { if (!active && !busy) setLaunchDismissed(false) }, [active, busy])

  // Running -> live once a new deployment is serving; a failure returns to the overview, which explains it.
  useEffect(() => {
    if (launch?.phase !== 'running' || busy || active || !status) return
    // The event stream marks an attempt finished a moment before the full status is reloaded. Until the Backend no
    // longer calls it current, nothing is known: reading that gap as success showed "Your website is live" for a
    // publish that had failed.
    if (status.current) return
    // "Live" only ever means a new deployment is serving. Anything else returns to the overview, which says why.
    if (!failed && published && status.live?.id && status.live.id !== launch.fromLiveId) { setLaunch({ ...launch, phase: 'live' }); return }
    setLaunch(null)
    if (view === 'launch') setView('main')
  }, [launch, busy, active, status, failed, published, view])

  // The "live" celebration is shown once: closing the panel returns it to the overview for next time.
  useEffect(() => {
    if (open || launch?.phase !== 'live') return
    setLaunch(null); setShareOpen(false); setView('main')
  }, [open, launch?.phase])

  // Smooth progress clock while publishing.
  useEffect(() => {
    if (launch?.phase !== 'running' || !open) return
    const timer = window.setInterval(() => setProgressClock(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [launch?.phase, open])

  useEffect(() => {
    try { setPromoDismissed(window.localStorage.getItem(PROMO_KEY) === '1') } catch { setPromoDismissed(false) }
  }, [])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || busy) return
      if (menuOpen) setMenuOpen(false)
      else if (shareOpen) setShareOpen(false)
      else if (view === 'launch') onClose()
      else if (editing) setEditing(false)
      else if (view !== 'main') setView('main')
      else onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onClose, menuOpen, shareOpen, editing, view])

  const request = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const session = await getCoreSession()
    if (!CORE_URL) throw new Error('Seltra Core is not configured for this dashboard.')
    const response = await fetch(`${CORE_URL}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${session.coreToken}`, 'content-type': 'application/json', ...(init.headers || {}) },
      cache: 'no-store',
    })
    const body = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok) {
      // The gateway answers { ok: false, error: { code, message } }; older routes put them at the top level.
      const nested = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : {}
      const message = typeof nested.message === 'string' ? nested.message : typeof body.message === 'string' ? body.message : undefined
      const code = typeof nested.code === 'string' ? nested.code : typeof body.code === 'string' ? body.code : undefined
      const issue = new Error(message ?? `Publish request failed (HTTP ${response.status}).`) as Error & { code?: string; status?: number }
      issue.code = code
      issue.status = response.status
      throw issue
    }
    return body as T
  }, [getCoreSession])

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!coreAppId) return
    const body = await request<PublishStatus>(`/api/publish/status?appId=${encodeURIComponent(coreAppId)}`, { signal })
    statusCache.set(String(coreAppId), body)
    setStatus(body)
    const page = await request<HistoryPage>(`/api/publish/deployments?appId=${encodeURIComponent(coreAppId)}&limit=10`, { signal })
    setHistory(Array.isArray(page.items) ? page.items : [])
  }, [coreAppId, request])

  useEffect(() => {
    if (!open || !coreAppId) return
    const controller = new AbortController()
    setLoading(true)
    setError('')
    void load(controller.signal).catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load publish status.') }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    const timer = window.setInterval(() => {
      if (!streamConnected) void load(controller.signal).catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not refresh publish status.') })
    }, 2_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [open, coreAppId, load, streamConnected])

  useEffect(() => {
    if (!open || !activeDeploymentId || !CORE_URL) return
    const controller = new AbortController()
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    let closed = false
    void (async () => {
      try {
        const session = await getCoreSession()
        const response = await fetch(`${CORE_URL}/api/publish/${encodeURIComponent(activeDeploymentId)}/events`, { headers: { authorization: `Bearer ${session.coreToken}`, accept: 'text/event-stream' }, signal: controller.signal, cache: 'no-store' })
        if (!response.ok || !response.body) throw new Error('Publish event stream is unavailable.')
        setStreamConnected(true)
        reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        while (!closed) {
          const item = await reader.read()
          if (item.done) break
          buffer += decoder.decode(item.value, { stream: true })
          let boundary = buffer.indexOf('\n\n')
          while (boundary >= 0) {
            const block = buffer.slice(0, boundary)
            buffer = buffer.slice(boundary + 2)
            const eventName = block.match(/^event:\s*(.+)$/m)?.[1]?.trim()
            const dataLine = block.match(/^data:\s*(.+)$/m)?.[1]
            if (dataLine) {
              const data = JSON.parse(dataLine) as { status?: string; message?: string; outcome?: string }
              if (eventName === 'stage') {
                if (data.status) setStatus((current) => current ? { ...current, current: current.current ? { ...current.current, status: data.status! } : current.current } : current)
                setStageMessage(data.message || '')
              }
              if (eventName === 'done') { setStreamConnected(false); await load(controller.signal) }
            }
            boundary = buffer.indexOf('\n\n')
          }
        }
      } catch {
        // handled below
      }
      // However the stream ends (a "done" event, the server closing it, or an error), go back to polling and reload
      // once. Leaving streamConnected set after a stream closed without "done" stopped polling for good, so the panel
      // kept showing the pre-publish or pre-rollback status.
      if (!controller.signal.aborted) {
        setStreamConnected(false)
        void load(controller.signal).catch(() => undefined)
      }
    })()
    return () => { closed = true; controller.abort(); void reader?.cancel().catch(() => undefined); setStreamConnected(false) }
  }, [open, activeDeploymentId, getCoreSession, load])

  // What search results and link previews will show: read from the app's own index.html.
  useEffect(() => {
    if (!open || (view !== 'appearance' && view !== 'launch') || !coreAppId || appearance !== undefined) return
    let cancelled = false
    void request<{ appearance: Appearance | null }>(`/api/publish/appearance?appId=${encodeURIComponent(coreAppId)}`)
      .then((body) => { if (!cancelled) setAppearance(body.appearance ?? null) })
      .catch(() => { if (!cancelled) setAppearance(null) })
    return () => { cancelled = true }
  }, [open, view, coreAppId, appearance, request])

  // The eye icon: visits over the last 7 days. Refreshed when the panel opens and once a minute while it stays open.
  useEffect(() => {
    if (!open || !published || !getVisits) { setVisits(null); return }
    let cancelled = false
    const refresh = () => { void getVisits().then((value) => { if (!cancelled) setVisits(value) }).catch(() => { if (!cancelled) setVisits(null) }) }
    refresh()
    const timer = window.setInterval(refresh, 60_000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [open, published, getVisits])

  const start = async (confirmReplaceLegacy = false, key = crypto.randomUUID()) => {
    if (!coreAppId) return
    setBusy(true); setError(''); setStageMessage('')
    if (!confirmReplaceLegacy) {
      progressRef.current = 0
      stageEnteredRef.current = { stage: '', at: Date.now() }
      setLaunch({ phase: 'running', fromLiveId: status?.live?.id ?? null })
      setLaunchDismissed(false); setShareOpen(false); setView('launch')
    }
    try {
      // The builder closes its run in the background after an edit finishes. Wait for that, and if the
      // Backend still reports an active build, keep retrying for a while instead of failing the click.
      if (beforePublish) { setStageMessage('Finishing your last change…'); await beforePublish().catch(() => undefined) }
      const deadline = Date.now() + 120_000
      for (;;) {
        try {
          await request('/api/publish/start', { method: 'POST', body: JSON.stringify({ appId: coreAppId, idempotencyKey: key, confirmReplaceLegacy }) })
          break
        } catch (cause) {
          const code = (cause as { code?: string }).code
          if ((code !== 'AGENT_RUN_ACTIVE' && code !== 'PUBLISH_IN_PROGRESS') || Date.now() >= deadline) throw cause
          if (code === 'PUBLISH_IN_PROGRESS') break
          setStageMessage('Finishing your last change…')
          await new Promise((resolve) => setTimeout(resolve, 3_000))
        }
      }
      setStageMessage('')
      await load()
    } catch (cause) {
      const issue = cause as Error & { code?: string }
      if (issue.code === 'LEGACY_STORE_LIVE_CONFIRMATION_REQUIRED' && !confirmReplaceLegacy) return start(true, key)
      setError(issue.message || 'The app could not be published.')
      setLaunch(null); setView('main')
    } finally { setBusy(false) }
  }

  const rollback = async (deploymentId: string) => {
    if (!coreAppId) return
    setBusy(true); setError('')
    try {
      await request('/api/publish/rollback', { method: 'POST', body: JSON.stringify({ appId: coreAppId, deploymentId, idempotencyKey: crypto.randomUUID() }) })
      await load()
      setView('main')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The previous version could not be restored.') }
    finally { setBusy(false) }
  }

  const unpublish = async () => {
    if (!coreAppId) return
    setBusy(true); setError('')
    try {
      await request('/api/publish/unpublish', { method: 'POST', body: JSON.stringify({ appId: coreAppId, idempotencyKey: crypto.randomUUID() }) })
      await load()
      setView('main')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The app could not be unpublished.') }
    finally { setBusy(false) }
  }

  const copyUrl = async () => {
    if (!liveUrl) return
    try { await navigator.clipboard.writeText(liveUrl); setCopied(true); window.setTimeout(() => setCopied(false), 1500) }
    catch { setError('Could not copy the public URL. Copy it from the address above.') }
  }

  const beginEdit = () => { setDraftSlug(slug); setSlugError(''); setEditing(true) }
  const saveSlug = async () => {
    const next = draftSlug.trim().toLowerCase()
    if (next === slug) { setEditing(false); return }
    if (!SLUG_PATTERN.test(next)) { setSlugError(tx('Use 3 to 63 letters, numbers or hyphens, starting and ending with a letter or number.')); return }
    setRenaming(true); setSlugError('')
    try {
      if (published && coreAppId) {
        // A live site moves with its address: Core binds the new hostname to the live deployment, proves it serves,
        // then retires the old one. The site never goes down and nothing has to be unpublished.
        const result = await request<{ slug?: string }>('/api/publish/rename', { method: 'POST', body: JSON.stringify({ appId: coreAppId, slug: next }) })
        onSlugChanged?.(result.slug ?? next)
        await load()
      } else {
        if (!onRenameSubdomain) return
        await onRenameSubdomain(next)
      }
      setEditing(false)
    }
    catch (cause) { setSlugError(cause instanceof Error ? cause.message : tx('That address is not available.')) }
    finally { setRenaming(false) }
  }

  const dismissPromo = () => {
    setPromoDismissed(true)
    try { window.localStorage.setItem(PROMO_KEY, '1') } catch { /* a remembered dismissal is a convenience */ }
  }

  const disabledMessage = useMemo(() => status?.enabled === false ? tx('Publishing is disabled on this service.') : '', [status?.enabled, language])
  if (!open) return null

  const dot = active ? null : <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${published ? 'bg-emerald-400' : failed ? 'bg-red-400' : 'bg-white/35'}`} />
  const unknownYet = !status && !error
  const title = unknownYet ? (store.dashboardApp?.publishedUrl ? tx('Published') : tx('Checking status…')) : active ? tx('Publishing…') : published ? tx('Published') : failed ? tx('Publish failed') : tx('Not published')
  const publishLabel = active ? tx('Publishing…') : failed ? (published ? tx('Retry update') : tx('Retry publish')) : published ? tx('Publish changes') : tx('Publish')
  const canPublish = !busy && !unknownYet && !active && !isAgentBusy && !editing && Boolean(coreAppId) && !disabledMessage && !upToDate
  const socialImage = appearance?.image || store.dashboardApp?.heroSnapshotUrl || store.heroSnapshotUrl || ''
  const previewHost = (liveUrl ? liveUrl.replace(/^https?:\/\//, '').replace(/\/$/, '') : `${slug}.${ROOT_DOMAIN}`)
  const siteUrl = liveUrl || `https://${slug}.${ROOT_DOMAIN}`

  // Launch progress: the band of the current stage, eased by how long that stage has been running. Never goes backwards.
  const launchStage = active && status?.current ? status.current.status : 'FINISHING'
  if (stageEnteredRef.current.stage !== launchStage) stageEnteredRef.current = { stage: launchStage, at: progressClock }
  const band = STAGE_BANDS[launchStage] ?? STAGE_BANDS.FINISHING
  const inStage = Math.max(0, progressClock - stageEnteredRef.current.at) / 1000
  const eased = band[0] + (band[1] - band[0]) * (1 - Math.exp(-inStage / band[2]))
  if (launch?.phase === 'live') progressRef.current = 100
  else if (launch?.phase === 'running') progressRef.current = Math.max(progressRef.current, Math.min(98, eased))
  const launchProgress = progressRef.current
  const launchCaption = launch?.phase === 'running'
    ? (stageMessage ? tx(stageMessage) : active && status?.current ? stageLabel(status.current.status) : tx('Getting ready…'))
    : ''
  const shareLinks = [
    { label: 'WhatsApp', href: `https://wa.me/?text=${encodeURIComponent(`${store.name} ${siteUrl}`)}` },
    { label: 'X', href: `https://twitter.com/intent/tweet?url=${encodeURIComponent(siteUrl)}&text=${encodeURIComponent(store.name)}` },
    { label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(siteUrl)}` },
  ]
  const nativeShare = async () => {
    setShareOpen(false)
    try { await navigator.share({ title: store.name, url: siteUrl }) } catch { /* the merchant closed the share sheet */ }
  }

  const subHeader = (label: string, onDone?: () => void) => (
    <div className="flex items-center justify-between px-5 pb-1 pt-5">
      <h2 className="text-[17px] font-semibold">{label}</h2>
      {onDone && <button type="button" onClick={onDone} className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white" aria-label={tx('Close')}><X className="h-4 w-4" /></button>}
    </div>
  )

  return (
    <section role="dialog" aria-modal="true" aria-labelledby="publish-panel-title" className="publish-panel-motion w-[420px] max-w-[calc(100vw-24px)] origin-top-right overflow-visible rounded-[20px] bg-[oklch(0.272_0.002_107)] text-white shadow-[0_0_0_1px_rgba(119,119,113,0.32),0_24px_70px_rgba(0,0,0,0.45)]">
      {view === 'main' && (
        <div className="max-h-[min(82vh,640px)] overflow-y-auto p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {dot}{active && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-300" aria-hidden="true" />}
              <h2 id="publish-panel-title" className="text-[17px] font-semibold">{title}</h2>
            </div>
            <div className="relative flex items-center gap-1">
              {published && !active && (
                <button
                  type="button"
                  onClick={() => onOpenAnalytics?.()}
                  disabled={!onOpenAnalytics}
                  aria-label={visits?.configured && !visits.unavailable ? `${visits.total} ${visits.total === 1 ? 'visit' : 'visits'}` : tx('Visits')}
                  title={visits?.configured && !visits.unavailable ? `${visits.total} ${visits.total === 1 ? 'visit' : 'visits'} in the last 7 days` : visits && !visits.configured ? tx('Visit tracking is not set up yet') : tx('Visits')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-sm text-white/70 hover:bg-white/10 hover:text-white disabled:cursor-default"
                >
                  <Eye className="h-4 w-4" />
                  {visits?.configured && !visits.unavailable ? <span className="tabular-nums">{visits.total}</span> : null}
                </button>
              )}
              <button type="button" onClick={() => setMenuOpen((value) => !value)} aria-label={tx('Published site actions')} aria-expanded={menuOpen} className="grid h-8 w-8 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"><MoreVertical className="h-4 w-4" /></button>
              {menuOpen && (
                <>
                  <button type="button" aria-label={tx('Close menu')} className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} />
                  <div role="menu" className="absolute right-0 top-9 z-20 w-[272px] overflow-hidden rounded-xl bg-[oklch(0.3_0.003_107)] py-1 text-sm shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_12px_32px_rgba(0,0,0,0.4)]">
                    <button role="menuitem" type="button" onClick={() => { setMenuOpen(false); setView('appearance') }} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-white/10"><Search className="h-4 w-4 text-white/60" />{tx('Social & search appearance')}</button>
                    <button role="menuitem" type="button" onClick={() => { setMenuOpen(false); setView('history') }} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-white/10"><History className="h-4 w-4 text-white/60" />{tx('Version history')}</button>
                    <a role="menuitem" href="https://seltra.co/docs" target="_blank" rel="noreferrer" onClick={() => setMenuOpen(false)} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-white/10"><BookOpen className="h-4 w-4 text-white/60" />{tx('View docs')}</a>
                    <div className="my-1 h-px bg-white/10" />
                    <button role="menuitem" type="button" disabled={!published || busy || active} onClick={() => { setMenuOpen(false); setView('unpublish') }} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-red-300 hover:bg-white/10 disabled:cursor-not-allowed disabled:text-red-300/40 disabled:hover:bg-transparent"><EyeOff className="h-4 w-4" />{tx('Unpublish')}</button>
                  </div>
                </>
              )}
            </div>
          </div>

          {published && !active && !failed && <p className="mt-1 pl-5 text-sm text-white/50">{upToDate ? tx('Your website is up to date') : tx('You have changes to publish')}</p>}

          {active && (
            <div role="status" className="mt-4 rounded-2xl bg-white/[0.06] px-4 py-3.5">
              <p className="text-sm font-medium">{status?.current ? stageLabel(status.current.status) : tx('Publishing…')}</p>
              {stageMessage && <p className="mt-1 break-words text-xs text-white/55">{stageMessage}</p>}
              {status?.queuePosition ? <p className="mt-1 text-xs text-white/55">{tx('Queue position')}: {status.queuePosition}</p> : null}
            </div>
          )}

          {failed && !active && (
            <div role="alert" className="mt-4 rounded-2xl bg-red-500/15 px-4 py-3.5 text-sm text-red-100">
              <p className="font-medium">{published ? tx('The latest update could not be published. Your live site is unchanged.') : tx('Publish failed.')}</p>
              {/* The technical reason stays in the publish record and server log; the merchant gets a plain next step. */}
              <p className="mt-1 text-xs text-red-100/80">{lastFailed?.buildLogTail ? tx('Seltra found a problem in your app while preparing it. Fix it with Seltra, then publish again.') : tx('Your work is saved. Press Retry publish to try again.')}</p>
              {lastFailed?.buildLogTail && <button type="button" onClick={() => onFixWithSeltra(lastFailed.buildLogTail!)} className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold underline"><Sparkles className="h-3.5 w-3.5" />{tx('Fix with Seltra')}</button>}
            </div>
          )}

          {!published && !active && !failed && !promoDismissed && (
            <div className="relative mt-4 overflow-hidden rounded-2xl bg-white/[0.06] p-4 pr-28">
              <p className="text-[15px] font-semibold">{tx('Ready to put your site live?')}</p>
              <p className="mt-1.5 text-sm leading-5 text-white/60">{tx('This lets visitors view what you’ve built. They never see the changes you make until you publish them.')}</p>
              <div aria-hidden="true" className="pointer-events-none absolute -right-3 top-1/2 h-24 w-28 -translate-y-1/2">
                <div className="absolute left-2 top-2 h-16 w-16 rounded-full bg-sky-500/80 blur-[10px]" />
                <div className="absolute right-3 top-4 h-16 w-16 rounded-full bg-fuchsia-500/80 blur-[10px]" />
                <div className="absolute left-6 top-6 h-12 w-12 rounded-full bg-emerald-400/70 blur-[8px]" />
                <Sparkles className="absolute left-9 top-8 h-9 w-9 text-white" />
              </div>
              <button type="button" onClick={dismissPromo} aria-label={tx('Dismiss')} className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full text-white/70 hover:bg-white/15 hover:text-white"><X className="h-3.5 w-3.5" /></button>
            </div>
          )}

          <div className="mt-5 flex items-center justify-between">
            <h3 className="text-[15px] font-semibold">{tx('Website URL')}</h3>
            <button type="button" onClick={() => (onUpgrade ? onUpgrade() : toast(tx('Custom domains are coming soon.')))} className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-300 hover:text-sky-200"><Plus className="h-3.5 w-3.5" />{tx('Add domain')}<span className="ml-1 inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-white/80"><Zap className="h-3 w-3" />Pro</span></button>
          </div>

          <div className="mt-2.5 divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10">
            {editing ? (
              <div className={ROW}>
                <img src="/assets/brand/favicon.png" alt="" className="h-4 w-4 shrink-0 rounded-sm" />
                <input
                  autoFocus
                  value={draftSlug}
                  onChange={(event) => { setDraftSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')); setSlugError('') }}
                  onKeyDown={(event) => { if (event.key === 'Enter') void saveSlug(); if (event.key === 'Escape') { event.stopPropagation(); setEditing(false) } }}
                  aria-label={tx('Subdomain')}
                  maxLength={63}
                  className="min-w-0 flex-1 bg-transparent font-semibold outline-none placeholder:text-white/30"
                />
                <span className="shrink-0 text-white/45">.{ROOT_DOMAIN}</span>
                <button type="button" onClick={() => setEditing(false)} aria-label={tx('Cancel')} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10"><X className="h-4 w-4" /></button>
                <button type="button" onClick={() => void saveSlug()} disabled={renaming} aria-label={tx('Save subdomain')} className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white text-black disabled:opacity-60">{renaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}</button>
              </div>
            ) : (
              <div className={ROW}>
                <img src="/assets/brand/favicon.png" alt="" className="h-4 w-4 shrink-0 rounded-sm" />
                <span className="min-w-0 flex-1 truncate"><span className="font-semibold">{address.sub}</span><span className="text-white/45">{address.rest}</span></span>
                {published && liveUrl && (
                  <>
                    <button type="button" onClick={() => void copyUrl()} aria-label={tx('Copy URL')} title={tx('Copy URL')} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white">{copied ? <Check className="h-4 w-4" /> : <Clipboard className="h-4 w-4" />}</button>
                    <a href={liveUrl} target="_blank" rel="noreferrer" aria-label={tx('Open site')} title={tx('Open site')} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"><ExternalLink className="h-4 w-4" /></a>
                  </>
                )}
                  <button type="button" onClick={beginEdit} disabled={(!onRenameSubdomain && !published) || active || renaming} aria-label={tx('Edit subdomain')} title={tx('Edit subdomain')} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"><Pencil className="h-4 w-4" /></button>
              </div>
            )}
            <button type="button" onClick={() => setView('visibility')} className={`${ROW} hover:bg-white/[0.04]`}>
              <Globe className="h-4 w-4 shrink-0 text-white/60" />
              <span className="flex-1 font-medium">{tx('Visible to anyone with the link')}</span>
              <ChevronRight className="h-4 w-4 shrink-0 text-white/45" />
            </button>
          </div>
          {slugError && <p role="alert" className="mt-2 text-xs text-red-300">{slugError}</p>}

          <button type="button" onClick={() => setView('security')} className="mt-3 flex w-full items-center gap-2.5 rounded-xl px-1 py-2 text-left text-[15px] font-medium hover:text-white">
            <ShieldCheck className={`h-4 w-4 shrink-0 ${securityIssue ? 'text-amber-300' : 'text-emerald-400'}`} />
            {securityIssue ? tx('Needs attention') : tx('No security findings')}
          </button>

          {error && <p role="alert" className="mt-2 rounded-xl bg-red-500/15 p-3 text-xs text-red-100">{error}</p>}
          {disabledMessage && <p className="mt-2 rounded-xl bg-amber-400/15 p-3 text-xs text-amber-100">{disabledMessage}</p>}
          {status?.workspaceStatus === 'RESTORING' && <p role="status" className="mt-2 rounded-xl bg-amber-400/15 p-3 text-xs text-amber-100">{tx('Restoring your workspace before publishing…')}</p>}
          {status?.workspaceStatus === 'CAPACITY' && <p role="status" className="mt-2 rounded-xl bg-amber-400/15 p-3 text-xs text-amber-100">{tx('Workspace capacity is full. This queued publish will retry automatically as capacity becomes available.')}</p>}

          <div className="mt-4 flex items-center justify-between gap-3">
            <p className="min-w-0 truncate text-[11px] text-white/40">
              {loading && !status ? tx('Loading publish status…') : isAgentBusy ? tx('Wait for the current build to finish.') : sourceSha ? `${tx('Live source')} ${sourceSha.slice(0, 10)}` : ''}
            </p>
            <button type="button" disabled={!canPublish} onClick={() => void start()} className={BUTTON_PRIMARY}>{active && <Loader2 className="h-4 w-4 animate-spin" />}{publishLabel}</button>
          </div>
        </div>
      )}

      {view === 'launch' && launch && (
        <div className="max-h-[min(82vh,640px)] overflow-y-auto p-5">
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => { setLaunchDismissed(true); setShareOpen(false); if (launch.phase === 'live') setLaunch(null); setView('main') }} aria-label={tx('Back')} className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"><ChevronLeft className="h-4 w-4" /></button>
            <button type="button" onClick={() => { if (launch.phase === 'live') { setLaunch(null); setView('main') } onClose() }} aria-label={tx('Close')} className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
          </div>

          <div role="status" aria-live="polite" className="flex flex-col items-center px-2 pb-1 text-center">
            <img key={launch.phase} src="/assets/brand/favicon.png" alt="" className={`h-11 w-11 rounded-xl ${launch.phase === 'live' ? 'publish-launch-live' : 'publish-launch-waiting'}`} />
            <h2 id="publish-panel-title" className="mt-4 text-[19px] font-semibold">{launch.phase === 'live' ? tx('Your website is live') : tx('Publishing your site…')}</h2>
            <div className="mt-1.5 flex max-w-full items-center gap-1.5 text-sm text-white/55">
              <span className="truncate">{previewHost}</span>
              <button type="button" onClick={() => void navigator.clipboard.writeText(siteUrl).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500) }).catch(() => undefined)} aria-label={tx('Copy URL')} title={tx('Copy URL')} className="grid h-6 w-6 shrink-0 place-items-center rounded-md hover:bg-white/10 hover:text-white">{copied ? <Check className="h-3.5 w-3.5" /> : <Clipboard className="h-3.5 w-3.5" />}</button>
            </div>

            {launch.phase === 'running' ? (
              <>
                <div className="publish-launch-track mt-5 h-1.5 w-48 overflow-hidden rounded-full" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(launchProgress)} aria-label={tx('Publishing progress')}>
                  <div className="h-full rounded-full bg-white/75 transition-[width] duration-300 ease-out" style={{ width: `${launchProgress}%` }} />
                </div>
                <p className="mt-2.5 h-4 text-xs text-white/45">{launchCaption}</p>
              </>
            ) : (
              <div className="publish-launch-rise relative mt-4 flex items-center gap-2">
                <button type="button" onClick={() => setShareOpen((value) => !value)} aria-expanded={shareOpen} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/15 px-4 text-sm font-medium hover:bg-white/10">{tx('Share it')}<ChevronDown className="h-3.5 w-3.5" /></button>
                <a href={siteUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-black hover:bg-white/90">{tx('Visit site')}<ArrowUpRight className="h-4 w-4" /></a>
                {shareOpen && (
                  <>
                    <button type="button" aria-label={tx('Close menu')} className="fixed inset-0 z-10 cursor-default" onClick={() => setShareOpen(false)} />
                    <div role="menu" className="absolute left-0 top-11 z-20 w-52 overflow-hidden rounded-xl bg-[oklch(0.3_0.003_107)] py-1 text-left text-sm shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_12px_32px_rgba(0,0,0,0.4)]">
                      <button role="menuitem" type="button" onClick={() => { void copyUrl(); setShareOpen(false) }} className="flex w-full items-center gap-3 px-3.5 py-2.5 hover:bg-white/10"><Clipboard className="h-4 w-4 text-white/60" />{tx('Copy link')}</button>
                      {shareLinks.map((item) => (
                        <a key={item.label} role="menuitem" href={item.href} target="_blank" rel="noreferrer" onClick={() => setShareOpen(false)} className="flex w-full items-center gap-3 px-3.5 py-2.5 hover:bg-white/10"><Share2 className="h-4 w-4 text-white/60" />{item.label}</a>
                      ))}
                      {typeof navigator !== 'undefined' && 'share' in navigator && (
                        <button role="menuitem" type="button" onClick={() => void nativeShare()} className="flex w-full items-center gap-3 px-3.5 py-2.5 hover:bg-white/10"><MoreHorizontal className="h-4 w-4 text-white/60" />{tx('More options…')}</button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="mt-6 rounded-2xl bg-white/[0.05] p-4">
            <p className="text-[15px] font-semibold">{tx('Get more visitors')}</p>
            <p className="mt-0.5 text-sm text-white/55">{tx('This is how your site shows up on Google. Seltra can help people find it.')}</p>
            <div className="mt-3 rounded-xl border border-white/10 bg-black/10 px-3.5 py-3">
              <div className="flex items-start gap-2">
                <img src="/assets/brand/favicon.png" alt="" className="mt-0.5 h-4 w-4 shrink-0 rounded-sm" />
                <p className="min-w-0 flex-1 truncate text-[15px] font-medium text-sky-300">{appearance?.title || store.name}</p>
                <button type="button" onClick={() => setView('appearance')} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/15 px-2 py-0.5 text-xs font-medium text-white/80 hover:bg-white/10"><Pencil className="h-3 w-3" />{tx('Edit')}</button>
              </div>
              <p className="mt-0.5 truncate text-sm text-emerald-300/90">{previewHost}</p>
              <p className="mt-0.5 line-clamp-2 text-sm text-white/55">{appearance === undefined ? tx('Loading…') : appearance?.description || tx('No description yet.')}</p>
            </div>
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              {onAskSeltra && <button type="button" onClick={() => { onAskSeltra('Help more people find this site: improve the page titles, meta descriptions, headings and social share image for search engines and link previews, keeping the content accurate.'); onClose() }} className="inline-flex h-9 items-center rounded-full bg-white/10 px-4 text-sm font-medium hover:bg-white/15">{tx('Get visitors')}</button>}
              <button type="button" onClick={() => (onUpgrade ? onUpgrade() : toast(tx('Custom domains are coming soon.')))} className="inline-flex h-9 items-center rounded-full bg-white/10 px-4 text-sm font-medium hover:bg-white/15">{tx('Get custom domain')}</button>
            </div>
          </div>
        </div>
      )}

      {view === 'visibility' && (
        <div className="p-5">
          <h2 className="text-[17px] font-semibold">{tx('Who can view your site?')}</h2>
          <div className="mt-4 space-y-2.5">
            <div className="flex items-center gap-3 rounded-2xl border-2 border-sky-400 bg-white/[0.04] px-3.5 py-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/10"><Globe className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">{tx('Public')}</span><span className="block text-sm text-white/55">{tx('Anyone with the link')}</span></span>
              <span aria-hidden="true" className="grid h-5 w-5 place-items-center rounded-full border-2 border-sky-400"><span className="h-2.5 w-2.5 rounded-full bg-sky-400" /></span>
            </div>
            <div aria-disabled="true" className="flex items-center gap-3 rounded-2xl border border-white/10 px-3.5 py-3 opacity-45">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/10"><Users className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1"><span className="flex items-center gap-2 text-[15px] font-semibold">{store.name}<span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px]"><Zap className="h-3 w-3" />{tx('Business')}</span></span><span className="block text-sm text-white/55">{tx('Anyone in the workspace')}</span></span>
              <span aria-hidden="true" className="h-5 w-5 rounded-full border-2 border-white/25" />
            </div>
            <div aria-disabled="true" className="flex items-center gap-3 rounded-2xl border border-white/10 px-3.5 py-3 opacity-45">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/10"><Lock className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1"><span className="flex items-center gap-2 text-[15px] font-semibold">{tx('Invite only')}<span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px]">{tx('Coming soon')}</span></span><span className="block text-sm text-white/55">{tx('Only invited people can view')}</span></span>
              <span aria-hidden="true" className="h-5 w-5 rounded-full border-2 border-white/25" />
            </div>
          </div>
          <div className="mt-5 flex items-center justify-between">
            <button type="button" onClick={() => setView('main')} className={BUTTON_QUIET}><ChevronLeft className="h-4 w-4" />{tx('Back')}</button>
            <button type="button" onClick={() => setView('main')} className={BUTTON_PRIMARY}>{tx('Done')}</button>
          </div>
        </div>
      )}

      {view === 'security' && (
        <div className="pb-5">
          {subHeader(tx('Security'))}
          <div className="px-5">
            <div className="mt-3 flex items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-3.5">
              <ShieldCheck className={`h-6 w-6 shrink-0 ${securityIssue ? 'text-amber-300' : 'text-emerald-400'}`} />
              <div><p className="text-[15px] font-semibold">{securityIssue ? tx('Needs attention') : tx('No security findings')}</p><p className="text-sm text-white/55">{securityIssue ? tx('The last save to your private repository did not finish.') : tx('Every publish runs these checks.')}</p></div>
            </div>
            <ul className="mt-4 space-y-3 text-[15px]">
              {[
                [tx('Private source repository'), tx('Your code is saved to a private GitHub repository.')],
                [tx('No secrets in your code'), tx('Files that look like keys or passwords are never saved or published.')],
                [tx('Verified deployment'), tx('The live site is built from the exact version that was saved, and is checked before it goes live.')],
              ].map(([label, detail]) => (
                <li key={label} className="flex items-start gap-3"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /><span><span className="block font-medium">{label}</span><span className="block text-sm text-white/55">{detail}</span></span></li>
              ))}
            </ul>
            <div className="mt-5"><button type="button" onClick={() => setView('main')} className={BUTTON_QUIET}><ChevronLeft className="h-4 w-4" />{tx('Back')}</button></div>
          </div>
        </div>
      )}

      {view === 'appearance' && (
        <div className="max-h-[min(82vh,640px)] overflow-y-auto pb-5">
          {subHeader(tx('Social & search appearance'))}
          <div className="space-y-4 px-5">
            {!published && (
              <div className="flex items-start gap-3 rounded-2xl bg-white/[0.06] px-4 py-3.5 text-sm">
                <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-white/60" />
                <p><span className="font-semibold">{tx('Your app isn’t published.')}</span> <span className="text-white/60">{tx('Social platforms and search engines can’t access it unless you publish it publicly.')}</span></p>
              </div>
            )}
            {appearance === undefined && <p className="text-sm text-white/55">{tx('Loading…')}</p>}
            {appearance !== undefined && (
              <>
                <div>
                  <p className="mb-2 text-sm font-semibold text-white/70">{tx('Social')}</p>
                  <div className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04]">
                    <div className="aspect-[1.91/1] w-full bg-white/[0.06]">{socialImage && <img src={socialImage} alt="" className="h-full w-full object-cover object-top" />}</div>
                    <div className="px-4 py-3">
                      <p className="text-[11px] uppercase tracking-wide text-white/45">{previewHost}</p>
                      <p className="mt-0.5 truncate text-[15px] font-semibold">{appearance?.title || store.name}</p>
                      <p className="line-clamp-2 text-sm text-white/55">{appearance?.description || tx('No description yet.')}</p>
                    </div>
                  </div>
                </div>
                <div>
                  <p className="mb-2 text-sm font-semibold text-white/70">{tx('Search')}</p>
                  <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
                    <div className="flex items-center gap-2 text-sm"><img src="/assets/brand/favicon.png" alt="" className="h-4 w-4 rounded-sm" /><span className="truncate text-emerald-300">{previewHost}</span></div>
                    <p className="mt-1 truncate text-[15px] font-medium text-sky-300">{appearance?.title || store.name}</p>
                    <p className="line-clamp-2 text-sm text-white/55">{appearance?.description || tx('No description yet.')}</p>
                  </div>
                </div>
              </>
            )}
            <div className="flex items-center justify-between pt-1">
              <button type="button" onClick={() => setView('main')} className={BUTTON_QUIET}><ChevronLeft className="h-4 w-4" />{tx('Back')}</button>
              {onAskSeltra && <button type="button" onClick={() => { onAskSeltra('Update the page title, meta description and social share image (Open Graph tags) so link previews and search results describe this app well.'); onClose() }} className="inline-flex h-10 items-center gap-2 rounded-full bg-white/10 px-4 text-sm font-medium hover:bg-white/15"><Pencil className="h-4 w-4" />{tx('Ask Seltra to edit')}</button>}
            </div>
          </div>
        </div>
      )}

      {view === 'history' && (
        <div className="max-h-[min(82vh,640px)] overflow-y-auto pb-5">
          {subHeader(tx('Version history'))}
          <div className="px-5">
            {history.length ? (
              <ul className="mt-3 space-y-2">
                {history.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.05] px-3.5 py-2.5">
                    <div className="min-w-0"><p className="text-sm font-medium">{stageLabel(item.status)}</p><p className="mt-0.5 truncate font-mono text-[11px] text-white/45">{item.sourceCommitSha?.slice(0, 10) || item.id}</p></div>
                    {item.rollbackEligible && item.status !== 'LIVE' && <button type="button" disabled={busy || active} onClick={() => void rollback(item.id)} className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium hover:bg-white/15 disabled:opacity-50"><RotateCcw className="h-3 w-3" />{tx('Restore')}</button>}
                  </li>
                ))}
              </ul>
            ) : <p className="mt-3 text-sm text-white/55">{loading ? tx('Loading history…') : tx('No deployments yet.')}</p>}
            {error && <p role="alert" className="mt-3 rounded-xl bg-red-500/15 p-3 text-xs text-red-100">{error}</p>}
            <div className="mt-4"><button type="button" onClick={() => setView('main')} className={BUTTON_QUIET}><ChevronLeft className="h-4 w-4" />{tx('Back')}</button></div>
          </div>
        </div>
      )}

      {view === 'unpublish' && (
        <div className="p-5">
          <h2 className="text-[17px] font-semibold">{tx('Unpublish this site?')}</h2>
          <p className="mt-2 text-sm leading-5 text-white/60">{tx('Visitors will no longer be able to open your site. Your app and its saved versions stay in Seltra, and you can publish again at any time.')}</p>
          {error && <p role="alert" className="mt-3 rounded-xl bg-red-500/15 p-3 text-xs text-red-100">{error}</p>}
          <div className="mt-5 flex items-center justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => { setError(''); setView('main') }} className={BUTTON_QUIET}>{tx('Cancel')}</button>
            <button type="button" disabled={busy} onClick={() => void unpublish()} className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-red-500 px-5 text-sm font-semibold text-white hover:bg-red-400 disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{tx('Unpublish')}</button>
          </div>
        </div>
      )}
    </section>
  )
}
