'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, ChevronRight, Circle, Loader2, Pause, RotateCcw } from 'lucide-react'
import type { WorkflowEvent } from '@/lib/builder/run-events'
import { elapsedActiveMs, groupQuestionnaires, groupToolCalls, mergeRunRecords, normalizeRunRecord, summarizeActivity } from '@/lib/run-activity/model'
import { attachmentRefusalText } from '@/lib/builder/attachment-refusal'
import { failureText } from '@/lib/run-activity/failure-text.mjs'
import { humanErrorMessage, isToolCallRunning, readableDiff, toolLabel } from '@/lib/run-activity/tool-presentation.mjs'
import { buildMerchantView, shortStepTitle, type MerchantRecord, type MerchantView } from '@/lib/run-activity/merchant-view'
import { CodeBlock, CodeBlockContent, CodeBlockHeader, CodeBlockTitle } from '@/components/ui/code-block'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker'
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'

const phaseLabel = (phase: string) => phase.split(/[_-]/).map((word) => word[0]?.toUpperCase() + word.slice(1)).join(' ')
const slotLabel = (slot: string) => slot === 'hero' ? 'Hero image' : slot.startsWith('service-card-imagery-for-') ? `Service card: ${phaseLabel(slot.slice('service-card-imagery-for-'.length).replace(/-service$/, ''))}` : phaseLabel(slot.replace(/[-_]/g, ' '))
const asText = (value: unknown) => typeof value === 'string' ? value : ''

export function RunActivityPanel({ startupLabel, events, active, liveItems = [], onContinue, onRetry, onOpenLogs, clientSteps = [], connection = 'closed', appName, onOpenPreview, onPublish, onSuggest }: { appName?: string; onOpenPreview?: () => void; onPublish?: () => void; onSuggest?: (text: string) => void; events: WorkflowEvent[]; active: boolean; liveItems?: Array<{ id: string; label: string; detail?: string; status: 'running' | 'done' | 'failed'; at: number }>; startupLabel?: string; onContinue?: () => void; onRetry?: () => void; onOpenLogs?: () => void; clientSteps?: Array<{ id: string; label: string; at: number; source: 'client' }>; connection?: 'live' | 'reconnecting' | 'closed' }) {
  const [now, setNow] = useState(0)
  const [debugEvents, setDebugEvents] = useState(false)
  useEffect(() => { if (!active) return; const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [active])
  useEffect(() => { setNow(Date.now()) }, [])
  useEffect(() => { setDebugEvents(process.env.NODE_ENV !== 'production' && new URLSearchParams(window.location.search).get('debug') === 'events') }, [])
  const records = useMemo(() => mergeRunRecords([], events.map((event) => normalizeRunRecord({
    id: `${event.runId}:${event.seq}`, runId: event.runId, seq: event.seq, eventKey: event.eventKey ?? null,
    ts: event.ts, type: event.sourceType ?? event.type, phase: event.sourcePhase ?? event.phase, agent: event.sourceAgent ?? event.actor,
    payload: event.sourcePayload ?? event.payload,
  })).filter((event): event is NonNullable<typeof event> => Boolean(event))), [events])
  const summary = useMemo(() => summarizeActivity(records), [records])
  const terminalLinesHidden = events.at(-1)?.trimmedTerminalLines ?? 0
  const previewFailure = records.findLast((event) => event.type === 'preview.failed')
  const runFailure = records.findLast((event) => event.type === 'run.failed')
  const editFailures = records.filter((event) => event.type === 'edit.failed')
  const checkpoint = records.findLast((event) => event.type === 'run.interrupted')
  const questionnaires = groupQuestionnaires(records)
  const preview = records.findLast((event) => event.type === 'preview.restoring' || event.type === 'preview.failed' || event.type === 'preview.ready')
  const laneAgents = [...new Set(records.map((event) => event.agent).filter((agent): agent is string => Boolean(agent)))]
  const verification = records.filter((event) => event.type === 'build.result' || event.type === 'browser.qa' || event.type === 'verify.result')
  const mergedToolCalls = groupToolCalls(records)
  const pendingCount = events.filter((event) => event.pending).length
  const lastFileWrite = new Map<string, number>()
  records.forEach((event, index) => { if (event.type === 'file.written' && typeof event.payload.path === 'string') lastFileWrite.set(event.payload.path, index) })
  const visibleRecords = records.filter((event, index) => event.type !== 'run.heartbeat' && (event.type !== 'file.written' || (typeof event.payload.path === 'string' && lastFileWrite.get(event.payload.path) === index)))
  const latestLive = liveItems.at(-1)
  const lastAt = Math.max(Date.parse(records.at(-1)?.ts ?? '') || 0, latestLive?.at ?? 0)
  const silentSeconds = lastAt ? Math.max(0, Math.floor((now - lastAt) / 1000)) : 0
  const elapsedSeconds = Math.floor(elapsedActiveMs(records, now) / 1000) || (clientSteps.length ? Math.max(0, Math.floor((now - clientSteps[0].at) / 1000)) : 0)

  const view = useMemo(() => buildMerchantView(records as MerchantRecord[], { status: summary.status, active, silentSeconds }), [records, summary.status, active, silentSeconds])
  const complete = view.state === 'complete'
  // One shimmering present-tense line, like the thread in Lovable; the finished work above it is dim past tense.
  // Before the first run event there is one steady line driven by real client milestones, so the
  // thread never goes blank between "request sent" and the first agent output.
  const shimmerText = active && records.length === 0 ? (startupLabel ?? 'Getting started') : view.state === 'running' && active
    ? view.phase === 'understanding' ? 'Understanding your business' : view.phase === 'planning' ? 'Planning your application' : view.current?.detail ?? view.current?.title ?? 'Thinking…'
    : null
  const stalled = active && silentSeconds >= 120
  const qa = records.findLast((event) => event.type === 'browser.qa')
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
  return <section className="w-full max-w-[680px] text-white" aria-live="polite" data-phase={view.phase} data-state={view.state}>
    {complete && <DoneBanner appName={appName} seconds={elapsedSeconds} qa={qa?.payload} onOpenPreview={onOpenPreview} onPublish={onPublish} onSuggest={onSuggest} />}
    {shimmerText && <p className="agent-thinking-text my-3 text-[16px] leading-[22px] motion-reduce:animate-none" data-testid="current-activity">{shimmerText}{connection === 'reconnecting' ? ' · Reconnecting' : ''}</p>}
    <div className="mt-2 space-y-2">
      {runFailure && (attachmentRefusalText(runFailure.payload)
        ? <HumanFailure title="A file wasn’t attached" payload={{ message: attachmentRefusalText(runFailure.payload) }} />
        : <HumanFailure title="The build stopped" payload={runFailure.payload} code={asText(runFailure.payload.code)} onRetry={onRetry} onOpenLogs={onOpenLogs} />)}
      {previewFailure && <HumanFailure title="The preview didn’t start" payload={previewFailure.payload} code={`${String(previewFailure.payload.attempts ?? '?')} attempts`} onRetry={onRetry} onOpenLogs={onOpenLogs} />}
      {checkpoint && summary.status === 'interrupted' && onContinue && <button type="button" onClick={onContinue} className="w-fit rounded-lg bg-emerald-400 px-3 py-2 text-xs font-semibold text-[#082012]">Tap to continue</button>}
      {stalled && <p role="status" className="rounded-lg border border-amber-300/15 bg-amber-300/[0.06] px-3 py-2 text-xs text-amber-100/75">No new activity for {Math.floor(silentSeconds / 60)} min · Seltra is still connected.</p>}
    </div>
    {records.length > 0 && <details className="group mt-3">
    <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-[12px] text-white/35 hover:text-white/60">Details<ChevronRight className="h-3 w-3 transition-transform group-open:rotate-90" /></summary>
    <div className="mt-1.5">
    {complete
      ? <details className="group mt-2 rounded-xl border border-white/[0.07] bg-white/[0.02]">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-[13px] text-white/60 hover:text-white/85"><span>What Seltra did</span><ChevronRight className="h-3.5 w-3.5 text-white/40 transition-transform group-open:rotate-90" /></summary>
          <div className="space-y-2.5 border-t border-white/[0.06] p-3">
            <ul className="space-y-1" aria-label="Completed milestones">{view.milestones.filter((item) => item.id !== 'ready').map((item) => <li key={item.id} className="flex items-baseline gap-2 text-xs"><Check className="h-3.5 w-3.5 shrink-0 translate-y-0.5 text-emerald-400/80" /><span className="text-white/70">{item.label}</span><span className="text-white/35">{item.summary}</span></li>)}</ul>
            {view.plan && <PlanChecklist plan={view.plan} />}
          </div>
        </details>
      : <>
          <PhaseLine phases={view.phases} />
          {view.plan && <PlanChecklist plan={view.plan} />}
          {view.assets && view.assets.ready < view.assets.total && view.current?.title !== 'Creating your visual assets' && <p className="mt-2 flex items-center gap-2 text-xs text-white/50" data-testid="assets-line"><Loader2 className="h-3 w-3 animate-spin text-emerald-300/70" />Creating visual assets<span className="text-white/35">· {view.assets.ready} of {view.assets.total} ready</span></p>}
        </>}
    <p className="mt-2 text-[11px] text-white/35" data-testid="preview-status" data-preview={view.preview.state}>Preview · {view.preview.label}</p>
    <details className="group mt-2 rounded-xl border border-white/[0.07] bg-white/[0.02]">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-[13px] text-white/50 hover:text-white/80"><span>Technical activity</span><span className="flex items-center gap-1 text-xs text-white/35">{elapsedSeconds > 0 ? `${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, '0')} · ` : ''}{view.technical.events} events<ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" /></span></summary>
    <div className="space-y-3 border-t border-white/[0.06] p-3">
      {pendingCount > 0 && <p role="status" className="text-[11px] text-emerald-200/60">Syncing {pendingCount} recent {pendingCount === 1 ? 'update' : 'updates'}…</p>}
      {editFailures.map((event) => <HumanFailure key={event.eventKey ?? event.seq} title={`Couldn’t edit ${asText(event.payload.path) || 'a file'}`} payload={event.payload} />)}
      {clientSteps.length > 0 && <div className="rounded-xl border border-white/10 bg-white/[0.025] p-3" data-source={clientSteps[0].source}><p className="mb-2 text-xs font-medium">Preparing workspace</p><div className="space-y-1.5">{clientSteps.map((step) => <p key={step.id} className="text-xs text-white/65"><span className="mr-2 text-emerald-300">{step.at <= now ? '✓' : '·'}</span>{step.label}<span className="ml-2 text-white/35">{Math.max(0, Math.floor((now - step.at) / 1000))}s</span></p>)}</div></div>}
      {questionnaires.map((group, requestIndex) => <Item key={group.requestId} variant="muted" size="sm"><ItemMedia variant="icon">{group.skipped ? <Circle /> : <Check />}</ItemMedia><ItemContent><ItemTitle>Setup questions {questionnaires.length > 1 ? requestIndex + 1 : ''}</ItemTitle><ItemDescription>{group.answered.length} of {group.questions.length || group.answered.length} answered{group.skipped ? ' · skipped' : ''}</ItemDescription>{group.answered.map((event, index) => <p key={event.eventKey ?? event.seq} className="text-xs text-white/65">{asText(event.payload.question) || asText(event.payload.questionId) || `Answer ${index + 1}`}: {asText(event.payload.answer) || asText(event.payload.value) || asText(event.payload.response)}</p>)}</ItemContent></Item>)}
      {summary.slots.length > 0 && <div className="space-y-2"><div className="flex justify-between text-xs font-medium"><span>Images</span><span className="text-white/45">{summary.slots.filter(([, data]) => data.state === 'generated' || data.url).length}/{summary.slots.length} ready · {summary.attempts} attempts</span></div>{summary.slots.map(([slot, data]) => <Item key={slot} variant="muted" size="xs"><ItemMedia variant={data.url ? 'image' : 'icon'}>{data.url ? <img src={String(data.url)} alt="" /> : data.state === 'generating' ? <Loader2 className="animate-spin" /> : <Circle />}</ItemMedia><ItemContent><ItemTitle className="text-xs">{slotLabel(slot)}</ItemTitle><ItemDescription>{asText(data.state) || 'Planned'}</ItemDescription></ItemContent></Item>)}</div>}
      {summary.failures > 0 && <Item variant="muted" size="xs"><ItemMedia variant="icon"><AlertTriangle className="text-amber-300" /></ItemMedia><ItemContent><ItemTitle className="text-xs">Image attempt warning</ItemTitle><ItemDescription>{summary.failures} generation attempt{summary.failures === 1 ? '' : 's'} failed; this does not mark the run failed.</ItemDescription></ItemContent></Item>}
      {summary.retryGroups.map((group, index) => <TraceCollapsible key={`retry-${group.startedAt}-${index}`}><TraceCollapsibleTrigger><TraceLine><TraceIcon><RotateCcw /></TraceIcon><TraceTitle>Retrying file edits ({group.count})</TraceTitle><TraceDescription>{group.paths.length} paths</TraceDescription></TraceLine></TraceCollapsibleTrigger><TraceCollapsibleContent><div className="space-y-1">{group.paths.map((path) => <p className="font-mono text-xs" key={path}>{path}</p>)}</div></TraceCollapsibleContent></TraceCollapsible>)}
      {preview?.type === 'preview.restoring' && <Item variant="muted" size="sm"><ItemMedia variant="icon"><Loader2 className="animate-spin" /></ItemMedia><ItemContent><ItemTitle>Restoring preview · attempt {String(preview.payload.attempt ?? '…')}</ItemTitle><ItemDescription>{Array.isArray(preview.payload.logTail) ? preview.payload.logTail.slice(-2).join(' · ') : 'Preview server is starting'}</ItemDescription></ItemContent></Item>}
      {records.some((event) => event.type === 'terminal.output') && <CodeBlock size="sm"><CodeBlockHeader><CodeBlockTitle>Preview boot output</CodeBlockTitle></CodeBlockHeader>{terminalLinesHidden > 0 && <p className="px-3 pt-2 text-[10px] text-white/40">{terminalLinesHidden} earlier lines hidden</p>}<CodeBlockContent className="max-h-80" wrap>{records.filter((event) => event.type === 'terminal.output').slice(-2000).map((event) => <span key={event.eventKey ?? event.seq} className={event.payload.stream === 'stderr' ? 'text-rose-300' : 'text-white/75'}>{event.payload.stream === 'stderr' ? '[stderr] ' : ''}{asText(event.payload.chunk)}{'\n'}</span>)}</CodeBlockContent></CodeBlock>}
      {verification.length > 0 && <div className="rounded-xl border border-white/10 bg-white/[0.025] p-3"><p className="mb-2 text-xs font-medium">Verification results</p><div className="space-y-1.5">{verification.map((event) => { const passed = event.type === 'build.result' ? event.payload.executed === true && event.payload.exitCode === 0 && event.payload.timedOut !== true : event.payload.status === 'passed' || event.payload.status === 'ok'; const label = event.type === 'build.result' ? 'Build' : event.type === 'browser.qa' ? 'Browser QA' : asText(event.payload.suite) || 'Verification'; return <Item key={event.eventKey ?? `${event.runId}:${event.seq}`} variant="muted" size="xs"><ItemMedia variant="icon">{passed ? <Check className="text-emerald-300" /> : <AlertTriangle className="text-amber-300" />}</ItemMedia><ItemContent><ItemTitle className="text-xs">{label}: {passed ? 'passed' : event.payload.status === 'unavailable' ? 'unavailable' : 'needs attention'}</ItemTitle><ItemDescription>{asText(event.payload.reason) || (event.payload.exitCode !== undefined ? `Exit code ${String(event.payload.exitCode)}` : '')}</ItemDescription></ItemContent></Item> })}</div></div>}
      {mergedToolCalls.length > 0 && <div className="max-h-72 space-y-0.5 overflow-y-auto overflow-x-hidden" aria-label="Tool calls">{mergedToolCalls.slice(-55).map((call) => <ToolCallRow key={call.id} payload={call.event.payload} running={isToolCallRunning(call, records, active)} />)}</div>}
      {checkpoint && <Item variant="outline" size="sm"><ItemMedia variant="icon"><Pause className="text-amber-300" /></ItemMedia><ItemContent><ItemTitle>Checkpoint preserved</ItemTitle><ItemDescription>{asText(checkpoint.payload.code) || asText(checkpoint.payload.reason) || 'Worker interrupted'}{typeof checkpoint.payload.ttlSeconds === 'number' ? ` · lease ${checkpoint.payload.ttlSeconds}s` : ''}</ItemDescription></ItemContent></Item>}
      {checkpoint && records.some((event) => event.seq > checkpoint.seq && event.type === 'run.resumed') && <Item variant="muted" size="xs"><ItemMedia variant="icon"><Check className="text-emerald-300" /></ItemMedia><ItemContent><ItemTitle className="text-xs">Restored from checkpoint</ItemTitle><ItemDescription>Continuing from the saved workspace state.</ItemDescription></ItemContent></Item>}
      {debugEvents && laneAgents.length > 1 && <div className="space-y-1.5">{laneAgents.map((agent) => { const laneEvents = records.filter((event) => event.agent === agent); const report = laneEvents.findLast((event) => event.type === 'subagent.finished' || event.type === 'agent.narration'); return <Item key={agent} variant="outline" size="xs"><ItemContent><ItemTitle className="text-xs">{phaseLabel(agent)} agent</ItemTitle><ItemDescription>{asText(report?.payload.summary) || `${laneEvents.length} recorded events`}</ItemDescription></ItemContent></Item> })}</div>}

      {debugEvents && laneAgents.length > 1 && <Marker variant="separator"><MarkerIcon /><MarkerContent>Agent lanes: {laneAgents.join(' · ')}</MarkerContent></Marker>}
      {visibleRecords.slice(-50).map((event) => {
        const title = event.type === 'file.written' ? `Wrote ${asText(event.payload.path) || 'file'}` : event.type === 'build.result' ? asText(event.payload.message) || 'Build check' : event.type === 'browser.qa' ? 'Browser QA result' : event.type === 'agent.narration' ? asText(event.payload.summary) : event.type.startsWith('tool.') || event.type === 'edit.failed' || event.type === 'edit.retry' || event.type === 'image.generation' || event.type === 'terminal.output' || event.type === 'agent-tool:todos-update' || event.type === 'step.progress' || event.type === 'run.started' || event.type === 'run.interrupted' || event.type === 'run.failed' || event.type === 'run.cancelled' || event.type === 'questionnaire.skipped' || event.type.startsWith('preview.') || event.type === 'asset.updated' || event.type === 'asset.generated' || event.type === 'asset.failed' || event.type === 'blueprint.ready' || event.type === 'blueprint.approved' || event.type === 'questionnaire.requested' || event.type === 'questionnaire.answered' || event.type === 'run.waiting_for_user' || event.type === 'phase.changed' ? '' : event.type
        if (!title) return null
        return <details key={event.eventKey ?? `${event.runId}:${event.seq}`}><summary className="list-none cursor-pointer"><TraceLine><TraceIcon><Circle /></TraceIcon><TraceTitle>{title}</TraceTitle><TraceDescription>{[event.agent, new Date(event.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')}</TraceDescription></TraceLine></summary><pre className="mt-1 max-h-48 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words pl-6 font-mono text-[10px] text-white/40">{JSON.stringify(event.payload, null, 2)}</pre></details>
      })}
      {liveItems.slice(-5).map((item) => { const failed = item.status === 'failed' && !complete; return <TraceLine key={item.id} status={item.status === 'running' ? 'running' : failed ? 'error' : undefined}><TraceIcon>{failed ? <AlertTriangle /> : item.status === 'running' ? <Loader2 className="animate-spin" /> : <Check />}</TraceIcon><TraceTitle>{item.status === 'failed' && complete ? item.label.replace(/^Retrying/, 'Retried') : item.label}</TraceTitle><TraceDescription>{item.detail}</TraceDescription></TraceLine> })}
      {debugEvents && records.length > 0 && <details className="pt-1"><summary className="cursor-pointer text-[11px] text-white/35">Raw events</summary><div className="mt-2 max-h-48 overflow-y-auto overflow-x-hidden space-y-1">{records.map((event) => <p key={event.eventKey ?? `${event.runId}:${event.seq}`} className="font-mono text-[10px] text-white/35">{event.seq} · {event.type} · {JSON.stringify(event.payload)}</p>)}</div></details>}
    </div>
    </details>
    </div>
    </details>}
  </section>
}

const formatDuration = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`

/**
 * The "you can stop watching" moment. It is driven by the run state, not by the preview iframe, so it appears as
 * soon as the run is verified and saved. It says what happened in plain words, what the browser check found, and what
 * the merchant can do next.
 */
function DoneBanner({ appName, seconds, qa, onOpenPreview, onPublish, onSuggest }: { appName?: string; seconds: number; qa?: Record<string, unknown>; onOpenPreview?: () => void; onPublish?: () => void; onSuggest?: (text: string) => void }) {
  const findings = Array.isArray(qa?.findings) ? (qa.findings as Array<{ severity?: string; message?: string }>).filter((item) => typeof item?.message === 'string') : []
  const high = findings.filter((item) => item.severity === 'high')
  const checked = qa?.status === 'passed' || qa?.status === 'issues'
  const needs = (high.length ? high : findings).slice(0, 3)
  const chips: Array<{ label: string; run: () => void }> = []
  if (onPublish) chips.push({ label: 'Publish my store', run: onPublish })
  if (onSuggest) {
    if (needs.length) chips.push({ label: 'Fix what the check found', run: () => onSuggest(`Fix these issues found by the browser check, then check again: ${needs.map((item) => item.message).join(' ')}`) })
    chips.push({ label: 'List what you assumed', run: () => onSuggest('List every value you made up in this build (prices, fees, discounts, phone numbers, addresses, policies) so I can confirm or correct them.') })
    chips.push({ label: 'Change the look', run: () => onSuggest('Show me three alternative colour and font directions for this brand and apply the one I choose.') })
  }
  return <section className="my-3 w-full max-w-[680px] rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.06] p-4" aria-label="Build finished" data-testid="done-banner">
    <p role="status" className="flex items-center gap-2 text-[17px] font-semibold text-white"><span className="grid h-6 w-6 place-items-center rounded-full bg-emerald-400 text-[#082012]"><Check className="h-4 w-4" strokeWidth={3} /></span>Done. {appName ? `${appName} is ready.` : 'Your app is ready.'}</p>
    <p className="mt-1.5 text-[13px] leading-5 text-white/65">{seconds > 0 ? `Built in ${formatDuration(seconds)}. ` : ''}You can stop watching: everything is saved, and the preview shows exactly what visitors will see.</p>
    {checked && (needs.length === 0
      ? <p className="mt-2 text-[13px] leading-5 text-emerald-100/80">Checked in a real browser at phone and desktop sizes, and nothing needs fixing.</p>
      : <div className="mt-2 text-[13px] leading-5 text-amber-100/85"><p>Checked in a real browser. {findings.length} {findings.length === 1 ? 'thing needs' : 'things need'} a look:</p><ul className="mt-1 list-disc space-y-0.5 pl-5 text-white/70">{needs.map((item, index) => <li key={index}>{item.message}</li>)}</ul></div>)}
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {onOpenPreview && <button type="button" onClick={onOpenPreview} className="rounded-lg bg-emerald-400 px-3.5 py-2 text-[13px] font-semibold text-[#082012] hover:bg-emerald-300">View your store</button>}
      {chips.map((chip) => <button key={chip.label} type="button" onClick={chip.run} className="rounded-full border border-white/15 px-3 py-1.5 text-[12.5px] text-white/80 hover:border-white/30 hover:text-white">{chip.label}</button>)}
    </div>
  </section>
}

function HumanFailure({ title, payload, code, onRetry, onOpenLogs }: { title: string; payload: Record<string, unknown>; code?: string; onRetry?: () => void; onOpenLogs?: () => void }) {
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

function readableToolDetail(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const value = input as Record<string, unknown>
  if (typeof value.old_string === 'string' || typeof value.new_string === 'string') {
    return [
      ...asText(value.old_string).split('\n').map((line) => `- ${line}`),
      ...asText(value.new_string).split('\n').map((line) => `+ ${line}`),
    ].join('\n')
  }
  for (const key of ['content', 'search_replace', 'diff', 'query', 'pattern', 'command']) {
    if (typeof value[key] === 'string' && value[key]) return readableDiff(value[key])
  }
  return ''
}

function ToolCallRow({ payload, running }: { payload: Record<string, unknown>; running: boolean }) {
  const failed = payload.state === 'error'
  const input = payload.input && typeof payload.input === 'object' ? payload.input as Record<string, unknown> : undefined
  const target = asText(payload.target) || asText(input?.path) || asText(input?.file_path) || asText(input?.filePath)
  const detail = readableToolDetail(payload.input)
  return <details className="group/tool">
    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-1.5 py-1 text-xs text-white/65 hover:bg-white/[0.04]">
      <span className="grid h-4 w-4 shrink-0 place-items-center">{running ? <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-300" /> : failed ? <AlertTriangle className="h-3.5 w-3.5 text-rose-300" /> : <Check className="h-3.5 w-3.5 text-emerald-400/80" />}</span>
      <span className="min-w-0 truncate"><span className="text-white/80">{toolLabel(asText(payload.name))}</span>{target ? <span className="text-white/40"> · {target}</span> : null}</span>
    </summary>
    <div className="ml-6 mt-1 space-y-1.5 pb-1.5">
      {failed && <p className="text-xs text-rose-200/90">{humanErrorMessage(payload)}</p>}
      {detail && <pre className="max-h-40 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words rounded-md bg-black/25 px-2 py-1.5 font-mono text-[11px] leading-4 text-white/60">{detail}</pre>}
      <details className="text-[11px] text-white/35"><summary className="w-fit cursor-pointer hover:text-white/60">Technical details</summary><pre className="mt-1 max-h-32 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words font-mono text-[10px] text-white/40">{JSON.stringify({ name: payload.name, errorName: payload.errorName, input: payload.input, output: payload.output, error: payload.error }, null, 2)}</pre></details>
    </div>
  </details>
}

/** One quiet line: only the reached phase is prominent; completed phases are muted, later ones fainter. */
function PhaseLine({ phases }: { phases: MerchantView['phases'] }) {
  return <ol className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]" aria-label="Build phases">
    {phases.map((item) => <li key={item.id} aria-current={item.status === 'active' ? 'step' : undefined} className={item.status === 'active' ? 'font-medium text-white' : item.status === 'completed' ? 'text-white/45' : 'text-white/25'}>
      {item.status === 'completed' ? <Check className="mr-0.5 inline h-3 w-3 -translate-y-px text-emerald-400/70" /> : null}{item.label}
    </li>)}
  </ol>
}

/** The single plan. Only the current step is prominent; the rest stay quiet. */
function PlanChecklist({ plan }: { plan: NonNullable<MerchantView['plan']> }) {
  return <div className="mt-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3" aria-label="Plan progress">
    <div className="mb-1.5 flex justify-between text-xs"><span className="font-medium text-white/70">Plan</span><span className="text-white/40">{plan.done} of {plan.total} done</span></div>
    <ol className="space-y-1">{plan.steps.map((step) => {
      const current = step.id === plan.currentId
      return <li key={step.id} aria-current={current ? 'step' : undefined} className={`flex items-start gap-2 text-xs ${current ? 'text-white' : step.status === 'failed' ? 'text-rose-200/80' : step.status === 'completed' ? 'text-white/40' : 'text-white/45'}`}>
        <span className="mt-0.5 shrink-0">{step.status === 'completed' ? <Check className="h-3.5 w-3.5 text-emerald-400/80" /> : step.status === 'failed' ? <AlertTriangle className="h-3.5 w-3.5 text-rose-300" /> : current ? <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-300" /> : <Circle className="h-3.5 w-3.5 text-white/25" />}</span>
        <span className="min-w-0 break-words">{shortStepTitle(step.title)}</span>
      </li>
    })}</ol>
  </div>
}
