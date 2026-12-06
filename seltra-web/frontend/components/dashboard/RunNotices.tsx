'use client'

import { attachmentRefusalText } from '@/lib/builder/attachment-refusal'
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { WorkflowEvent } from '@/lib/builder/run-events'
import { elapsedActiveMs, mergeRunRecords, normalizeRunRecord, summarizeActivity } from '@/lib/run-activity/model'
import { failureText } from '@/lib/run-activity/failure-text.mjs'
import { humanErrorMessage } from '@/lib/run-activity/tool-presentation.mjs'
import { buildMerchantView, type MerchantRecord } from '@/lib/run-activity/merchant-view'

const asText = (value: unknown) => typeof value === 'string' ? value : ''

export type RunMeta = {
  /** The backend verified the run, the preview is live and nothing failed. */
  complete: boolean
  elapsedSeconds: number
  runId: string
  /** True once a real app version exists (the first write of a page), the trigger for opening the preview. */
  previewReady: boolean
  failure?: Record<string, unknown>
  previewFailure?: Record<string, unknown>
  interrupted: boolean
  silentSeconds: number
}

/**
 * Run state for the chat. Everything that used to be a panel in the stream (event counts, lanes, plan checklist,
 * "Done" card) is gone: the stream shows the conversation, and this only supplies the facts around it.
 */
export function useRunMeta({ events, active, appName }: { events: WorkflowEvent[]; active: boolean; appName?: string }): RunMeta {
  const [now, setNow] = useState(0)
  useEffect(() => { if (!active) return; const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [active])
  useEffect(() => { setNow(Date.now()) }, [])
  const records = useMemo(() => mergeRunRecords([], events.map((event) => normalizeRunRecord({
    id: `${event.runId}:${event.seq}`, runId: event.runId, seq: event.seq, eventKey: event.eventKey ?? null,
    ts: event.ts, type: event.sourceType ?? event.type, phase: event.sourcePhase ?? event.phase, agent: event.sourceAgent ?? event.actor,
    payload: event.sourcePayload ?? event.payload,
  })).filter((event): event is NonNullable<typeof event> => Boolean(event))), [events])
  const summary = useMemo(() => summarizeActivity(records), [records])
  const lastAt = Date.parse(records.at(-1)?.ts ?? '') || 0
  const silentSeconds = lastAt && now ? Math.max(0, Math.floor((now - lastAt) / 1000)) : 0
  const view = useMemo(() => buildMerchantView(records as MerchantRecord[], { status: summary.status, active, silentSeconds }), [records, summary.status, active, silentSeconds])
  const complete = view.state === 'complete'
  const runFailure = records.findLast((event) => event.type === 'run.failed')
  const previewFailure = records.findLast((event) => event.type === 'preview.failed')
  const checkpoint = records.findLast((event) => event.type === 'run.interrupted')

  // The tab title is the signal for someone who switched tabs while the build ran.
  useEffect(() => {
    if (!complete) return
    const original = document.title
    const done = `✓ ${appName ? `${appName} is ready` : 'Your app is ready'}`
    const apply = () => { if (document.visibilityState === 'hidden') document.title = done }
    const restore = () => { if (document.visibilityState === 'visible') document.title = original }
    apply()
    document.addEventListener('visibilitychange', restore)
    return () => { document.removeEventListener('visibilitychange', restore); document.title = original }
  }, [complete, appName])

  return {
    complete,
    elapsedSeconds: Math.floor(elapsedActiveMs(records, now || Date.now()) / 1000),
    runId: records.at(-1)?.runId ?? '',
    previewReady: view.preview.state === 'ready',
    failure: runFailure?.payload,
    previewFailure: previewFailure?.payload,
    interrupted: Boolean(checkpoint) && summary.status === 'interrupted',
    silentSeconds,
  }
}

function Failure({ title, payload, code, onRetry, onOpenLogs }: { title: string; payload: Record<string, unknown>; code?: string; onRetry?: () => void; onOpenLogs?: () => void }) {
  const human = humanErrorMessage(payload)
  // Details that only repeat the sentence above add nothing.
  const technical = failureText(payload) === human ? '' : failureText(payload)
  return <div role="alert" className="rounded-xl border border-rose-300/20 bg-rose-300/[0.05] px-3.5 py-3">
    <p className="flex items-center gap-2 text-sm font-medium text-rose-100"><AlertTriangle className="h-4 w-4 shrink-0 text-rose-300" />{title}</p>
    <p className="mt-1 text-[13px] leading-5 text-white/70">{human}</p>
    {(technical || code) && <details className="mt-1.5 text-xs text-white/45"><summary className="w-fit cursor-pointer hover:text-white/70">Technical details</summary><pre className="mt-1.5 max-h-48 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words font-mono text-[11px] text-white/45">{[code, technical].filter(Boolean).join('\n')}</pre></details>}
    {(onRetry || onOpenLogs) && <div className="mt-2.5 flex gap-2">{onRetry && <button type="button" onClick={onRetry} className="rounded-md bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-[#082012]">Retry</button>}{onOpenLogs && <button type="button" onClick={onOpenLogs} className="rounded-md border border-white/15 px-3 py-1.5 text-xs">Open logs</button>}</div>}
  </div>
}

/** The only run furniture left in the chat: honest failure, interruption and stall notices. */
export function RunNotices({ meta, active, onRetry, onOpenLogs, onContinue }: { meta: RunMeta; active: boolean; onRetry?: () => void; onOpenLogs?: () => void; onContinue?: () => void }) {
  const stalled = active && meta.silentSeconds >= 360
  if (!meta.failure && !meta.previewFailure && !meta.interrupted && !stalled) return null
  return <div className="w-full max-w-[788px] space-y-2" aria-live="polite">
    {meta.failure && (asText(meta.failure.code) === 'ATTACHMENT_REFUSED' || attachmentRefusalText(meta.failure)
      ? <Failure title="A file wasn’t attached" payload={{ message: attachmentRefusalText(meta.failure) ?? meta.failure.message }} />
      : <Failure title="The build stopped" payload={meta.failure} code={asText(meta.failure.code)} onRetry={onRetry} onOpenLogs={onOpenLogs} />)}
    {meta.previewFailure && <Failure title="The preview didn’t start" payload={meta.previewFailure} code={`${String(meta.previewFailure.attempts ?? '?')} attempts`} onRetry={onRetry} onOpenLogs={onOpenLogs} />}
    {meta.interrupted && onContinue && <button type="button" onClick={onContinue} className="w-fit rounded-lg bg-emerald-400 px-3 py-2 text-xs font-semibold text-[#082012]">Tap to continue</button>}
    {stalled && <p role="status" className="rounded-lg border border-amber-300/15 bg-amber-300/[0.06] px-3 py-2 text-xs text-amber-100/75">No new activity for {Math.floor(meta.silentSeconds / 60)} min · Seltra is still connected.</p>}
  </div>
}
