//build/run.service.ts
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { toUserCredits } from '../common/credit-plan'
import type { MessageEvent } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { prisma } from '../db'
import { resolveUserIdFromAuthorization } from '../auth/resolve-user'
import { attachGeneratedProductPhoto } from '../store/product-images'
import { Prisma } from '@prisma/client'
import { Observable } from 'rxjs'
import { EventEmitter } from 'node:events'
import { assertRunEventPayloadSize } from './run-payload-limits'
import { runItemCost } from '../credits/credits.service'
import { promoteConversation } from '../store/store-count'

const RUN_EVENT_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 20_000 }

export type PersistedRunState = 'queued' | 'running' | 'waiting_for_user' | 'stopping' | 'stopped' | 'interrupted' | 'failed' | 'paused_no_credits' | 'completed'

type WorkflowPhase = 'planning' | 'awaiting_approval' | 'preparing' | 'building' | 'verifying' | 'ready' | 'failed'
const STREAM_SAFETY_POLL_MS = 20_000
const STREAM_HEARTBEAT_MS = 15_000
const TERMINAL_RUN_STATES = new Set<PersistedRunState>(['completed', 'failed', 'stopped'])
const COMPLETED_PREVIEW_GRACE_MS = 90_000

export function canAppendToTerminalRun(state: string, type: string) {
  return state === 'completed' && type.startsWith('preview.')
}

/** Plain events only add a run_events row; the rest need append()'s evidence, asset, heartbeat or terminal handling. */
export function isBulkInsertableEvent(type: string) {
  return type !== 'run.heartbeat' && type !== 'file.written' && !type.startsWith('asset.') && !terminalRunState(type)
}

/**
 * When the latest agent turn on a run ended, or null while it is still going. A run can carry several turns (a
 * follow-up message continues it), so only a run.worker.completed after the last run.started counts: an older
 * turn's completion says nothing about the one in progress.
 */
export async function latestTurnFinishedAt(runId: string): Promise<Date | null> {
  const [started, finished] = await Promise.all([
    prisma.runEvent.findFirst({ where: { runId, type: 'run.started' }, orderBy: { seq: 'desc' }, select: { seq: true } }),
    prisma.runEvent.findFirst({ where: { runId, type: 'run.worker.completed' }, orderBy: { seq: 'desc' }, select: { seq: true, ts: true } }),
  ])
  return finished && (!started || finished.seq > started.seq) ? finished.ts : null
}

/** How long after its turn ended an open run is treated as finished work the browser never closed. */
export const FINISHED_TURN_GRACE_MS = 90_000

/** A run.completed sent for a Chat turn (`mode: 'chat'`), which writes nothing and needs no build evidence. */
export function isChatCompletion(payload: unknown): boolean {
  return Boolean(payload && typeof payload === 'object' && !Array.isArray(payload) && (payload as Record<string, unknown>).mode === 'chat')
}

export function terminalRunState(type: string): PersistedRunState | undefined {
  if (type === 'run.completed') return 'completed'
  if (type === 'run.failed' || type === 'preview.failed') return 'failed'
  if (type === 'run.stopped') return 'stopped'
  return undefined
}

export function staleRunDisposition(run: { state: string; phase: string | null }) {
  if (run.state === 'running' && run.phase === 'verifying') return { state: 'failed' as const, type: 'run.failed' }
  if (run.state === 'queued' || run.state === 'running' || run.state === 'stopping') return { state: 'interrupted' as const, type: 'run.interrupted' }
  return null
}

export function runStalenessSeconds(configured: string | undefined): number {
  const parsed = Number(configured ?? 900)
  return Number.isFinite(parsed) ? Math.max(60, parsed) : 900
}

function visibleText(value: unknown, fallback: string, limit: number) {
  if (typeof value !== 'string') return fallback
  const text = value.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').replace(/[\u0000-\u001f]+/g, ' ').trim()
  const leaksPromptContract = /for every new build request|first visible assistant output|prompt[- ]contract|system prompt|reasoning_content/i.test(text)
  const resemblesJson = /^\s*(?:\{[\s\S]*\}|\[[\s\S]*\])\s*$/.test(text)
  return text && !leaksPromptContract && !resemblesJson ? text.slice(0, limit) : fallback
}

function workflowPhase(type: string, phase: string | null): WorkflowPhase {
  if (type === 'run.failed' || type === 'preview.failed' || phase === 'failed') return 'failed'
  if (type === 'run.completed' || type === 'run.summary') return 'ready'
  if (type === 'run.timing' || type === 'save.state' || type === 'restore.state') return 'building'
  if (type === 'agent.narration') return phase === 'planning' || phase === 'preparing' || phase === 'verifying' ? phase : 'building'
  if (type === 'run.summary' || phase === 'ready') return 'ready'
  if (phase === 'planning' || phase === 'awaiting_approval' || phase === 'preparing' || phase === 'building' || phase === 'verifying') return phase
  if (type === 'run.completed') return 'verifying'
  if (type === 'blueprint.ready' || type === 'questionnaire.requested' || type === 'run.waiting_for_user') return 'awaiting_approval'
  if (type === 'blueprint.approved' || type === 'assets.planned' || type === 'asset.updated' || type === 'questionnaire.answered' || phase === 'preparing') return 'preparing'
  if (/preview\.|verify|step\.progress/.test(type) || phase === 'verify' || phase === 'verifying') return 'verifying'
  if (phase === 'build' || phase === 'building' || type.startsWith('run.')) return 'building'
  return 'planning'
}

export function workflowEventType(type: string): string {
  if (type === 'phase.changed') return 'phase_changed'
  if (type === 'blueprint.ready' || type === 'blueprint.approved') return 'phase_changed'
  if (type === 'step.progress') return 'task_updated'
  if (type === 'file.written') return 'file_written'
  if (type === 'build.result') return 'status'
  if (type === 'assets.planned' || type === 'asset.updated' || type === 'asset.generated' || type === 'asset.failed') return 'asset_updated'
  if (type === 'run.timing' || type === 'save.state' || type === 'restore.state' || type === 'questionnaire.requested' || type === 'questionnaire.answered' || type === 'questionnaire.skipped' || type === 'browser.qa') return 'status'
  if (type === 'preview.failed') return 'error'
  if (/^preview\./.test(type)) return 'preview_state'
  if (type === 'run.failed') return 'error'
  if (type === 'run.summary' || type === 'run.completed' || type === 'agent.narration') return 'message'
  if (type.startsWith('run.')) return 'phase_changed'
  return 'status'
}

export function workflowPayload(type: string, payload: unknown): Record<string, unknown> {
  const value = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
  if (type === 'run.started') return { status: 'Starting your build' }
  if (type === 'phase.changed') return { status: visibleText(value.status, 'Working', 160) }
  if (type === 'run.timing') {
    const phase = typeof value.phase === 'string' ? value.phase : 'unknown'
    const ms = Number.isFinite(Number(value.ms)) ? Number(value.ms) : null
    return {
      phase,
      ...(ms !== null ? { ms } : {}),
      ...(typeof value.startedAt === 'string' ? { startedAt: value.startedAt } : {}),
      ...(typeof value.endedAt === 'string' ? { endedAt: value.endedAt } : {}),
      ...(typeof value.meta === 'object' && value.meta ? { meta: value.meta } : {}),
    }
  }
  if (type === 'save.state') {
    const state = typeof value.state === 'string' ? value.state : 'pending'
    return {
      state,
      ...(typeof value.sha === 'string' ? { sha: value.sha.slice(0, 64) } : {}),
      ...(Number.isSafeInteger(value.filesCount) ? { filesCount: Number(value.filesCount) } : {}),
      ...(typeof value.message === 'string' ? { message: visibleText(value.message, '', 240) } : {}),
    }
  }
  if (type === 'restore.state') {
    const state = typeof value.state === 'string' ? value.state : 'waking'
    return {
      state,
      ...(typeof value.reason === 'string' ? { reason: visibleText(value.reason, '', 240) } : {}),
      ...(typeof value.browseUrl === 'string' ? { browseUrl: value.browseUrl.slice(0, 500) } : {}),
    }
  }
  if (type === 'questionnaire.requested') {
    const questions = Array.isArray(value.questions) ? value.questions : Array.isArray(value.questionnaire) ? value.questionnaire : []
    return {
      questionCount: questions.length,
      ...(questions.length ? { questions: questions.slice(0, 12) } : {}),
    }
  }
  if (type === 'questionnaire.answered') {
    const answered = Number.isSafeInteger(value.answered) ? Number(value.answered) : Number.isSafeInteger(value.count) ? Number(value.count) : 0
    return { answered }
  }
  if (type === 'questionnaire.skipped') {
    return { skipped: true, ...(typeof value.reason === 'string' ? { reason: visibleText(value.reason, '', 240) } : {}) }
  }
  if (type === 'blueprint.ready') {
    const blueprint = value.blueprint && typeof value.blueprint === 'object' && !Array.isArray(value.blueprint)
      ? value.blueprint as Record<string, unknown>
      : null
    return {
      status: 'Plan ready',
      ...(typeof value.appName === 'string' ? { appName: visibleText(value.appName, '', 120) } : {}),
      ...(blueprint ? {
        plan: {
          ...(Array.isArray(blueprint.pages) ? { pages: blueprint.pages.slice(0, 12) } : {}),
          ...(blueprint.palette && typeof blueprint.palette === 'object' ? { palette: blueprint.palette } : {}),
        },
      } : {}),
    }
  }
  if (type === 'blueprint.approved') return { status: 'Plan approved. Building your app.' }
  if (type === 'run.stopped') return { status: 'Build stopped. Your saved work is ready to continue.' }
  if (type === 'run.completed') {
    const status = typeof value.status === 'string' ? value.status.toLowerCase() : 'ready'
    const reasons = Array.isArray(value.reasons)
      ? value.reasons
          .filter((reason): reason is string => typeof reason === 'string')
          .map((reason) => visibleText(reason, '', 240))
          .filter(Boolean)
      : []
    const fallbackSummary = status === 'degraded'
      ? 'Your app is ready to preview, but a few non-fatal checks need follow-up.'
      : 'Your app is ready to preview.'
    return {
      ...(status === 'degraded' ? { status: 'degraded' } : status === 'failed' ? { status: 'failed' } : {}),
      ...(reasons.length ? { reasons } : {}),
      summary: visibleText(value.summary, fallbackSummary, 1200),
    }
  }
  if (type === 'files.persisted') {
    const n = Number.isSafeInteger(value.changed) ? value.changed as number : 0
    return { message: n ? `Saved ${n} file${n === 1 ? '' : 's'}` : 'Workspace checkpoint saved' }
  }
  if (type === 'manifest.verified') return { message: value.verified === true ? 'Workspace verified' : 'Verifying workspace' }
  if (type === 'file.written') {
    const rawPath = typeof value.path === 'string' ? value.path.trim().replaceAll('\\', '/') : ''
    const path = rawPath.split('/').filter((part) => part && part !== '.').join('/').slice(0, 240)
    const bytes = Number.isSafeInteger(value.bytes) && (value.bytes as number) >= 0 ? value.bytes as number : 0
    return { path, bytes }
  }
  if (type === 'build.result') {
    const message = value.timedOut === true
      ? 'Build timed out'
      : value.executed === true && value.exitCode === 0
        ? 'Build passed'
        : `Build failed (exit ${Number.isSafeInteger(value.exitCode) ? value.exitCode : 'unknown'})`
    return { message }
  }
  if (type === 'preview.ready') return { state: 'ready', reason: null, ...(Number.isSafeInteger(value.status) ? { status: value.status } : {}) }
  if (type === 'preview.restoring') return { state: 'restoring', reason: 'Preview is reconnecting.' }
  if (type === 'preview.failed') return { state: 'unavailable', reason: visibleText(value.error, 'The preview could not start.', 240) }
  if (type === 'assets.planned') return { slot: 'visuals', state: value.complete === true ? 'ready' : 'planned', url: null }
  if (type === 'asset.updated' || type === 'asset.generated' || type === 'asset.failed') {
    const validStates = new Set(['generating', 'generated', 'fallback', 'skipped', 'failed'])
    return {
      slot: typeof value.slot === 'string' ? value.slot.slice(0, 80) : 'asset',
      state: type === 'asset.generated' ? 'generated' : type === 'asset.failed' ? 'failed' : typeof value.state === 'string' && validStates.has(value.state) ? value.state : 'pending',
      url: typeof value.url === 'string' && (/^(?:public)?\/assets\/[a-z0-9._/-]+$/i.test(value.url) || /^https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/image\/upload\/[^\s"'<>]+$/i.test(value.url)) ? value.url.slice(0, 500) : null,
      ...(typeof value.prompt === 'string' ? { prompt: visibleText(value.prompt, '', 1200) } : {}),
      ...(typeof value.error === 'string' ? { error: value.error.replace(/[\r\n]+/g, ' ').slice(0, 240) } : {}),
      ...(value.source === 'pexels' || value.source === 'pixabay' || value.source === 'unsplash' ? { source: value.source } : {}),
      ...(typeof value.attribution === 'string' ? { attribution: visibleText(value.attribution, '', 300) } : {}),
    }
  }
  if (type === 'run.failed') return {
    code: typeof value.code === 'string' ? value.code : 'BUILD_FAILED',
    user_message: visibleText(value.message ?? value.error ?? value.reason, 'The build could not be completed. Retry to continue.', 500),
    retryable: true,
  }
  if (type === 'run.summary') {
    const todos = Array.isArray(value.todos) ? value.todos : []
    const completed = todos.filter((todo) => todo && typeof todo === 'object' && (todo as Record<string, unknown>).status === 'completed').length
    const total = todos.length
    const fallback = total ? `Build complete. ${completed} of ${total} steps are complete; the preview passed its HTTP 200 check.` : 'Build complete. The preview passed its HTTP 200 check.'
    return { summary: visibleText(value.summary, fallback, 1200) }
  }
  if (type === 'agent.narration') {
    const summary = visibleText(value.summary, '', 1200)
    return summary ? { summary } : {}
  }
  if (type === 'step.progress') {
    const todos = Array.isArray(value.todos) ? value.todos.slice(0, 20).map((todo, index) => {
      if (!todo || typeof todo !== 'object') return null
      const task = todo as Record<string, unknown>
      const state = task.status === 'completed' || task.status === 'in_progress' || task.status === 'pending' ? task.status : 'pending'
      return {
        id: typeof task.id === 'string' ? task.id.slice(0, 120) : `task-${index}`,
        title: visibleText(task.content, 'Build task', 160),
        state,
      }
    }).filter(Boolean) : []
     return {
      tasks: todos,
      ...(typeof value.current === 'string' ? { current: visibleText(value.current, 'Working on your app', 160) } : {}),
      ...(Number.isSafeInteger(value.completed) ? { completed: value.completed } : {}),
      ...(Number.isSafeInteger(value.total) ? { total: value.total } : {}),
    }
  }
  if (type === 'status') {
    const text = typeof value.message === 'string' ? value.message : typeof value.status === 'string' ? value.status : ''
    const message = visibleText(text, '', 160)
    return message ? { message } : {}
  }
  return {}
}

/** Bounds and validates the gateway's browser QA result before it is stored as a run event. */
function sanitizeBrowserQa(input: Record<string, unknown> | undefined): Record<string, unknown> {
  const status = input?.status === 'passed' || input?.status === 'issues' ? input.status : 'unavailable'
  if (status === 'unavailable') {
    return { status: 'unavailable', reason: String(input?.reason ?? 'Browser QA is not available in the sandbox image.').slice(0, 300), source: 'gateway' }
  }
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 10).map((item) => item.slice(0, 200)) : [])
  const findings = (Array.isArray(input?.findings) ? input.findings : [])
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .slice(0, 25)
    .map((item) => ({
      severity: item.severity === 'high' || item.severity === 'medium' ? item.severity : 'low',
      code: String(item.code ?? 'finding').slice(0, 40),
      message: String(item.message ?? '').slice(0, 240),
      ...(typeof item.viewport === 'string' ? { viewport: item.viewport.slice(0, 20) } : {}),
    }))
  const screenshotBytes = Number.isSafeInteger(input?.screenshotBytes) && (input?.screenshotBytes as number) > 0 ? input?.screenshotBytes : undefined
  return {
    status: status === 'passed' && findings.length === 0 ? 'passed' : 'issues',
    source: 'gateway',
    consoleErrors: strings(input?.consoleErrors),
    failedRequests: strings(input?.failedRequests),
    findings,
    ...(typeof input?.screenshotPath === 'string' ? { screenshotPath: input.screenshotPath.slice(0, 300) } : {}),
    ...(screenshotBytes ? { screenshotBytes } : {}),
  }
}

@Injectable()
export class RunService implements OnModuleInit, OnModuleDestroy {
  async appendBatch(runId: string, events: Array<{ type: string; phase?: string; agent?: string; payload?: Record<string, unknown>; state?: PersistedRunState; eventKey?: string }>, authorization?: string) {
    if (!Array.isArray(events) || events.length < 1 || events.length > 100) throw new BadRequestException('Run event batch must contain between 1 and 100 events.')
    // Persisted sequence order must match the browser's emission order. Plain events (no side effects
    // beyond the event row) are inserted together: one authorisation and one transaction for the whole
    // run of them, because append() costs about eight database round trips per event and a batch of 50
    // took minutes against a remote database. Events with side effects (file/asset evidence, terminal
    // and heartbeat events) still go through append(), in order.
    let accepted = 0
    let index = 0
    while (index < events.length) {
      if (!isBulkInsertableEvent(events[index].type)) {
        await this.append(runId, { ...events[index], payload: events[index].payload ?? {} }, authorization)
        accepted += 1
        index += 1
        continue
      }
      let end = index
      while (end < events.length && isBulkInsertableEvent(events[end].type)) end += 1
      accepted += await this.appendSimpleGroup(runId, events.slice(index, end).map((event) => ({ ...event, payload: event.payload ?? {} })), authorization)
      index = end
    }
    return { accepted }
  }

  /** Inserts consecutive plain events with one auth check and one transaction. Returns how many events it handled. */
  async appendSimpleGroup(runId: string, events: Array<{ type: string; phase?: string; agent?: string; payload: Record<string, unknown>; state?: PersistedRunState; eventKey?: string }>, authorization?: string): Promise<number> {
    for (const event of events) assertRunEventPayloadSize(event.type, event.payload)
    const run = await prisma.run.findUnique({ where: { id: runId } })
    if (!run) throw new NotFoundException('Run not found.')
    await this.ownerId(run.projectId, authorization)
    const sequentially = async () => {
      for (const event of events) await this.append(runId, event, authorization)
      return events.length
    }
    // A finished run has special rules (late preview events, terminal guards); keep them in one place.
    if (TERMINAL_RUN_STATES.has(run.state as PersistedRunState)) return sequentially()
    let inserted = 0
    try {
      inserted = await prisma.$transaction((tx) => this.insertPlainEvents(tx, runId, events), RUN_EVENT_TRANSACTION_OPTIONS)
    } catch (error) {
      // A concurrent request stored one of the same eventKeys: let append() resolve each event idempotently.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return sequentially()
      throw error
    }
    // The run finished while the batch was being written: apply the per-event terminal rules.
    if (inserted < 0) return sequentially()
    if (inserted > 0) this.runWake.emit(runId)
    return events.length
  }

  /**
   * Inserts plain events in one go inside the caller's transaction: events whose eventKey already exists are
   * skipped, the rest get consecutive sequence numbers. Returns the number inserted, or -1 when the run is
   * already finished (the caller then applies the per-event terminal rules).
   */
  private async insertPlainEvents(tx: Prisma.TransactionClient, runId: string, events: Array<{ type: string; phase?: string; agent?: string; payload: Record<string, unknown>; state?: PersistedRunState; eventKey?: string }>): Promise<number> {
    const keys = events.flatMap((event) => event.eventKey ? [event.eventKey] : [])
    const known = new Set(keys.length
      ? (await tx.runEvent.findMany({ where: { runId, eventKey: { in: keys } }, select: { eventKey: true } })).map((row) => row.eventKey)
      : [])
    const fresh = events.filter((event) => {
      if (!event.eventKey) return true
      if (known.has(event.eventKey)) return false
      known.add(event.eventKey)
      return true
    })
    if (!fresh.length) return 0
    const lastState = [...fresh].reverse().find((event) => event.state)?.state
    const lastPhase = [...fresh].reverse().find((event) => event.phase)?.phase
    const [sequence] = await tx.$queryRaw<Array<{ lastEventSeq: number }>>`UPDATE runs SET "lastEventSeq" = "lastEventSeq" + ${fresh.length}, "lastHeartbeatAt" = NOW(), "updatedAt" = NOW()${lastState ? Prisma.sql`, "state" = ${lastState}` : Prisma.empty}${lastPhase ? Prisma.sql`, "phase" = ${lastPhase}` : Prisma.empty} WHERE id = ${runId} AND "state" NOT IN ('completed', 'failed', 'stopped') RETURNING "lastEventSeq"`
    if (!sequence) return -1
    const firstSeq = sequence.lastEventSeq - fresh.length + 1
    await tx.runEvent.createMany({ data: fresh.map((event, offset) => ({
      runId,
      seq: firstSeq + offset,
      eventKey: event.eventKey,
      type: event.type,
      phase: event.phase,
      agent: event.agent,
      payload: event.payload as Prisma.InputJsonObject,
    })) })
    return fresh.length
  }

  /**
   * Stores the build evidence the Core gateway collected from the real sandbox workspace (an executed build,
   * the verified file manifest, the persisted file rows) so the completion gate judges facts, not browser
   * claims. Called server to server with the service secret; the run must belong to the workspace owner.
   * Evidence is recorded as it was observed: a failed build or a missing asset is stored as such and the
   * gate then rejects the run honestly.
   */
  async recordGatewayEvidence(input: {
    userId: string
    workspaceKey: string
    runId: string
    coreAppId: number
    build: { executed: boolean; exitCode: number; durationMs: number; command: string }
    manifest: { verified: boolean; pagesRouted: boolean; assetsVerified: boolean; packageScriptsValid: boolean; mismatches: string[] }
    browserQa: Record<string, unknown>
    files: Array<{ path: string; bytes: number; sha256: string }>
  }) {
    const tenant = await prisma.tenant.findFirst({ where: { ownerId: input.userId, coreWorkspaceKey: input.workspaceKey }, select: { id: true } })
    if (!tenant) throw new ForbiddenException('You do not own this workspace.')
    const run = await prisma.run.findUnique({ where: { id: input.runId } })
    if (!run || run.projectId !== tenant.id) throw new NotFoundException('Run not found.')
    if (TERMINAL_RUN_STATES.has(run.state as PersistedRunState)) return { recorded: false, reason: 'run_finished' as const }
    if (!Array.isArray(input.files) || input.files.length > 2_000) throw new BadRequestException('A run can record at most 2000 files.')
    const files = input.files.map((file) => {
      const path = typeof file?.path === 'string' ? file.path.replaceAll('\\', '/').replace(/^\.?\/+/, '') : ''
      if (!path || path.length > 400 || path.split('/').includes('..') || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(file.sha256)) {
        throw new BadRequestException('File evidence is invalid.')
      }
      return { path, bytes: file.bytes, sha256: file.sha256.toLowerCase() }
    })
    const app = await prisma.tenantApp.findUnique({ where: { tenantId_coreAppId: { tenantId: tenant.id, coreAppId: input.coreAppId } }, select: { corePath: true, name: true } })
    const corePathParts = app?.corePath?.replaceAll('\\', '/').split('/').filter(Boolean) ?? []
    const appSlug = corePathParts.at(-1) || app?.name?.toLocaleLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80)
    const rows = files.map((file) => ({ projectId: tenant.id, path: appSlug ? `apps/${appSlug}/${file.path}` : file.path, contentHash: file.sha256, size: file.bytes, lastRunId: input.runId }))
    const mismatches = (Array.isArray(input.manifest?.mismatches) ? input.manifest.mismatches : []).slice(0, 50).map((item) => String(item).slice(0, 200))
    const key = (type: string) => `gateway-evidence:${input.runId}:${type}`
    const events = [
      { type: 'build.result', phase: 'verify', agent: 'gateway', eventKey: key('build.result'), payload: { executed: input.build?.executed === true, exitCode: Number.isSafeInteger(input.build?.exitCode) ? input.build.exitCode : 1, durationMs: Number.isFinite(input.build?.durationMs) ? Math.round(input.build.durationMs) : 0, command: String(input.build?.command ?? '').slice(0, 200), source: 'gateway' } },
      { type: 'manifest.verified', phase: 'verify', agent: 'gateway', eventKey: key('manifest.verified'), payload: { verified: input.manifest?.verified === true && mismatches.length === 0, pagesRouted: input.manifest?.pagesRouted === true, assetsVerified: input.manifest?.assetsVerified === true, packageScriptsValid: input.manifest?.packageScriptsValid === true, mismatches, fileCount: rows.length, source: 'gateway' } },
      { type: 'browser.qa', phase: 'verify', agent: 'gateway', eventKey: key('browser.qa'), payload: sanitizeBrowserQa(input.browserQa) },
    ]
    for (const event of events) assertRunEventPayloadSize(event.type, event.payload)
    await prisma.$transaction(async (tx) => {
      if (rows.length) {
        // Replace rather than upsert one by one: a re-run of the same save only moves these rows to this run.
        await tx.projectFile.deleteMany({ where: { projectId: tenant.id, path: { in: rows.map((row) => row.path) } } })
        await tx.projectFile.createMany({ data: rows })
      }
      await this.insertPlainEvents(tx, input.runId, events)
    }, RUN_EVENT_TRANSACTION_OPTIONS)
    this.runWake.emit(input.runId)
    return { recorded: true as const, files: rows.length }
  }

  private readonly logger = new Logger(RunService.name)
  private readonly runWake = new EventEmitter()
  private reaperTimer?: NodeJS.Timeout
  private reaperRunning = false
  private lastSweepAt = 0
  constructor(private readonly jwt: JwtService) {}

  onModuleInit() {
    const configuredInterval = process.env.RUN_REAPER_INTERVAL_MS
    const intervalMs = configuredInterval === undefined ? 0 : Number(configuredInterval)
    if (!Number.isFinite(intervalMs) || intervalMs < 0) {
      this.logger.warn('Invalid RUN_REAPER_INTERVAL_MS; scheduled run cleanup is disabled.')
      return
    }
    if (intervalMs === 0) return
    this.reaperTimer = setInterval(() => void this.runReaperSafely(), intervalMs)
    this.reaperTimer.unref()
  }

  onModuleDestroy() {
    if (this.reaperTimer) clearInterval(this.reaperTimer)
  }

  private async ownerId(projectId: string, authorization?: string) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (!userId) throw new ForbiddenException('Authentication is required.')
    const tenant = await prisma.tenant.findFirst({ where: { id: projectId, ownerId: userId }, select: { id: true } })
    if (!tenant) throw new ForbiddenException('You do not have access to this project.')
    return userId
  }

  async start(projectId: string, workspaceId: string | undefined, authorization: string | undefined, idempotencyKey?: string, mode?: string) {
    const userId = await this.ownerId(projectId, authorization)
    // A project that began as a conversation becomes a store (and counts toward the plan) once a build is asked for in it.
    if (mode !== 'chat' && mode !== 'plan') {
      const refusal = await promoteConversation(projectId, userId)
      if (refusal) throw new BadRequestException(refusal)
    }
    await this.sweepIfDue()
    if (idempotencyKey) {
      const existing = await prisma.run.findUnique({ where: { idempotencyKey } })
      if (existing) {
        if (existing.projectId !== projectId || existing.userId !== userId) throw new ConflictException('This idempotency key is already assigned to another project run.')
        return existing
      }
    }
    const active = await prisma.run.findFirst({
      where: { projectId, state: { in: ['queued', 'running', 'waiting_for_user', 'stopping', 'paused_no_credits'] } },
      orderBy: { createdAt: 'desc' },
    })
    if (active) {
      // The browser closes a run once its turn is verified. When that tab went away first (a reload while the build
      // was being saved), the run stays open with its turn already finished. Handing it to the next message made that
      // message inherit a finished run, and nothing closed it again, so Publish waited on it. Close it and start fresh.
      const finishedAt = active.state === 'queued' || active.state === 'running' ? await latestTurnFinishedAt(active.id) : null
      if (!finishedAt || Date.now() - finishedAt.getTime() < FINISHED_TURN_GRACE_MS) return active
      await this.append(active.id, { type: 'run.completed', phase: 'verify', payload: { outcome: 'completed', closedBy: 'next_message' }, eventKey: `closed-by-next-message:${active.id}` }, authorization)
        .catch((error) => this.logger.warn(`Could not close finished run ${active.id}: ${error instanceof Error ? error.message : 'unknown'}`))
    }
    try {
      return await prisma.run.create({ data: {
        projectId,
        workspaceId,
        userId,
        state: 'queued',
        idempotencyKey,
      } })
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
      if (idempotencyKey) {
        const existing = await prisma.run.findUnique({ where: { idempotencyKey } })
        if (existing) {
          if (existing.projectId !== projectId || existing.userId !== userId) throw new ConflictException('This idempotency key is already assigned to another project run.')
          return existing
        }
      }
      const racedActive = await prisma.run.findFirst({
        where: { projectId, state: { in: ['queued', 'running', 'waiting_for_user', 'stopping', 'paused_no_credits'] } },
        orderBy: { createdAt: 'desc' },
      })
      if (racedActive) return racedActive
      throw error
    }
  }

  async active(projectId: string, authorization?: string) {
    await this.ownerId(projectId, authorization)
    await this.sweepIfDue()
    return prisma.run.findFirst({
      // Include completed runs so an older failed run cannot keep presenting
      // a resume action after a later build succeeded.
      where: { projectId, state: { in: ['queued', 'running', 'waiting_for_user', 'stopping', 'paused_no_credits', 'stopped', 'interrupted', 'failed', 'completed'] } },
      orderBy: { createdAt: 'desc' },
      include: { events: { orderBy: { seq: 'asc' }, take: 300 } },
    })
  }

  async snapshot(runId: string, authorization?: string) {
    const run = await prisma.run.findUnique({ where: { id: runId }, include: { events: { orderBy: { seq: 'asc' } } } })
    if (!run) throw new NotFoundException('Run not found.')
    await this.ownerId(run.projectId, authorization)
    const swept = await this.sweepIfDue()
    return swept
      ? await prisma.run.findUnique({ where: { id: runId }, include: { events: { orderBy: { seq: 'asc' } } } }) ?? run
      : run
  }

  async append(runId: string, event: { type: string; phase?: string; agent?: string; payload: Record<string, unknown>; state?: PersistedRunState; eventKey?: string }, authorization?: string) {
    assertRunEventPayloadSize(event.type, event.payload)
    const run = await prisma.run.findUnique({ where: { id: runId } })
    if (!run) throw new NotFoundException('Run not found.')
    await this.ownerId(run.projectId, authorization)
    const eventTerminalState = terminalRunState(event.type)
    const latePreviewEvent = canAppendToTerminalRun(run.state, event.type)
    if (TERMINAL_RUN_STATES.has(run.state as PersistedRunState) && eventTerminalState !== run.state && !latePreviewEvent) return run
    if (event.type === 'run.heartbeat') {
      return prisma.run.update({ where: { id: runId }, data: { lastHeartbeatAt: new Date() } })
    }
    let inserted = false
    try {
    const created = await prisma.$transaction(async (tx) => {
      if (event.eventKey) {
        const existing = await tx.runEvent.findUnique({ where: { runId_eventKey: { runId, eventKey: event.eventKey } } })
        if (existing) return existing
      }
      const completionStatus = event.type === 'run.completed' && event.payload && typeof event.payload === 'object'
        ? String((event.payload as Record<string, unknown>).status ?? '').toLowerCase()
        : ''
      const degradedCompletion = event.type === 'run.completed' && completionStatus === 'degraded'
      const failures = event.type === 'run.completed' ? await this.completionFailures(tx, runId, run.projectId, degradedCompletion, isChatCompletion(event.payload)) : []
      const storedType = failures.length ? 'run.failed' : event.type
      const storedState = failures.length
        ? 'failed'
        : latePreviewEvent
          ? run.state
        : terminalRunState(storedType) ?? (degradedCompletion ? (event.state ?? 'completed') : event.state)
      const storedPayload = failures.length
        ? { code: 'COMPLETION_GATE_FAILED', message: 'Required build evidence is missing or failed.', evidenceFailures: failures }
        : event.payload
      const terminalGuard = terminalRunState(storedType)
        ? Prisma.sql`AND ("state" NOT IN ('completed', 'failed', 'stopped') OR "state" = ${terminalRunState(storedType)})`
        : Prisma.sql`AND "state" NOT IN ('completed', 'failed', 'stopped')`
      const [sequence] = await tx.$queryRaw<Array<{ lastEventSeq: number }>>`UPDATE runs SET "lastEventSeq" = "lastEventSeq" + 1, "lastHeartbeatAt" = NOW(), "updatedAt" = NOW()${storedState ? Prisma.sql`, "state" = ${storedState}` : Prisma.empty}${event.phase ? Prisma.sql`, "phase" = ${event.phase}` : Prisma.empty}${TERMINAL_RUN_STATES.has(storedState as PersistedRunState) ? Prisma.sql`, "endedAt" = NOW()` : Prisma.empty} WHERE id = ${runId} ${terminalGuard} RETURNING "lastEventSeq"`
      if (!sequence) return tx.run.findUniqueOrThrow({ where: { id: runId } })
      const seq = sequence.lastEventSeq
      const created = await tx.runEvent.create({ data: {
        runId,
        seq,
        eventKey: event.eventKey,
        type: storedType,
        phase: event.phase,
        agent: event.agent,
        payload: storedPayload as Prisma.InputJsonObject,
      } })
      inserted = true
      if (event.type === 'file.written') {
        const path = event.payload.path
        const bytes = event.payload.bytes
        const sha256 = event.payload.sha256
        if (typeof path !== 'string' || !path.trim() || path.startsWith('/') || path.split(/[\\/]/).includes('..') || !Number.isSafeInteger(bytes) || (bytes as number) < 0 || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(sha256)) {
          throw new ConflictException('File-write evidence is invalid.')
        }
        const coreAppId = Number(event.payload.appId)
        const app = Number.isSafeInteger(coreAppId) && coreAppId > 0
          ? await tx.tenantApp.findUnique({ where: { tenantId_coreAppId: { tenantId: run.projectId, coreAppId } }, select: { corePath: true, name: true } })
          : null
        const corePathParts = app?.corePath?.replaceAll('\\', '/').split('/').filter(Boolean) ?? []
        const appSlug = corePathParts.at(-1) || app?.name?.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80)
        const normalizedPath = path.replaceAll('\\', '/').replace(/^\/+/, '')
        const filePath = appSlug ? `apps/${appSlug}/${normalizedPath}` : normalizedPath
        await tx.projectFile.upsert({
          where: { projectId_path: { projectId: run.projectId, path: filePath } },
          update: { contentHash: sha256.toLowerCase(), size: bytes as number, lastRunId: runId },
          create: { projectId: run.projectId, path: filePath, contentHash: sha256.toLowerCase(), size: bytes as number, lastRunId: runId },
        })
      }
      if ((event.type === 'asset.updated' || event.type === 'asset.generated' || event.type === 'asset.failed') && typeof event.payload.slot === 'string') {
        const slot = event.payload.slot.slice(0, 80)
        const appId = Number(event.payload.appId)
        const state = event.type === 'asset.generated' ? 'generated' : event.type === 'asset.failed' ? 'failed' : typeof event.payload.state === 'string' ? event.payload.state.slice(0, 32) : 'pending'
        const storageRef = Number.isSafeInteger(appId) && appId > 0 ? `core:${appId}:${slot}` : `run:${runId}:${slot}`
        const assetData = {
          kind: 'generated_image',
          slot,
          status: state,
          sourceUrl: typeof event.payload.url === 'string' ? event.payload.url.slice(0, 500) : null,
          prompt: typeof event.payload.prompt === 'string' ? event.payload.prompt.slice(0, 2000) : null,
          license: event.payload.source === 'pexels'
            ? 'https://www.pexels.com/license/'
            : event.payload.source === 'pixabay'
              ? 'https://pixabay.com/service/license-summary/'
              : event.payload.source === 'unsplash'
                ? 'https://unsplash.com/license'
                : null,
          attribution: typeof event.payload.attribution === 'string' ? event.payload.attribution.slice(0, 500) : null,
          error: typeof event.payload.error === 'string' ? event.payload.error.slice(0, 1000) : null,
          storageRef,
        }
        const asset = await tx.projectAsset.findFirst({ where: { projectId: run.projectId, storageRef }, select: { id: true } })
        if (asset) await tx.projectAsset.update({ where: { id: asset.id }, data: assetData })
        else await tx.projectAsset.create({ data: { projectId: run.projectId, ...assetData } })
        // The product's own photo, already stored by the browser: put it on the product so the Products tab shows it.
        if (event.type === 'asset.generated' && typeof event.payload.photoUrl === 'string') {
          void attachGeneratedProductPhoto(run.projectId, slot, event.payload.photoUrl).catch(() => false)
        }
      }
      if (storedType === 'run.failed' || event.type === 'preview.failed') {
        await tx.tenantApp.updateMany({
          where: { tenantId: run.projectId, lastRunId: runId },
          data: {
            status: 'failed',
            errorCode: typeof storedPayload.code === 'string' ? storedPayload.code : event.type === 'preview.failed' ? 'PREVIEW_FAILED' : 'BUILD_FAILED',
            errorDetail: typeof storedPayload.message === 'string'
              ? storedPayload.message
              : typeof storedPayload.error === 'string'
                ? storedPayload.error
                : 'The build failed.',
          },
        })
      }
      if (storedType === 'run.completed') {
        await this.createWorkspaceSnapshot(tx, run.projectId, runId, 'final')
        const summarySeq = seq + 1
        // Say only what the browser check really did; "unavailable" and "issues" must never read as "verified".
        const qaEvent = await tx.runEvent.findFirst({ where: { runId, type: 'browser.qa' }, orderBy: { seq: 'desc' } })
        const qaPayload = qaEvent?.payload && typeof qaEvent.payload === 'object' && !Array.isArray(qaEvent.payload) ? qaEvent.payload as Record<string, unknown> : null
        const qaFindings = Array.isArray(qaPayload?.findings) ? qaPayload.findings.length : 0
        const verifiedSummary = qaPayload?.status === 'passed'
          ? 'Build completed: production build, browser check, workspace manifest, and preview readiness were verified.'
          : qaPayload?.status === 'issues'
            ? `Build completed: production build, workspace manifest, and preview readiness were verified. The browser check found ${qaFindings || 'some'} thing${qaFindings === 1 ? '' : 's'} to review.`
            : 'Build completed: production build, workspace manifest, and preview readiness were verified. The browser check could not run.'
        await tx.runEvent.create({
          data: {
            runId,
            seq: summarySeq,
            type: 'run.summary',
            phase: 'ready',
            agent: 'supervisor',
            payload: {
              summary: degradedCompletion
                ? 'Build completed with required build, workspace manifest, and preview checks; an image fallback or unavailable browser QA was recorded.'
                : verifiedSummary,
            },
          },
        })
        await tx.run.update({ where: { id: runId }, data: { lastEventSeq: summarySeq } })
      }
      return created
    }, RUN_EVENT_TRANSACTION_OPTIONS)
    if (inserted) this.runWake.emit(runId)
    return created
    } catch (error) {
      if (event.eventKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await prisma.runEvent.findUnique({ where: { runId_eventKey: { runId, eventKey: event.eventKey } } })
        if (existing) return existing
      }
      throw error
    }
  }

  async appendInternal(runId: string, event: { type: string; phase?: string; agent?: string; payload: Record<string, unknown>; state?: PersistedRunState; eventKey?: string }) {
    assertRunEventPayloadSize(event.type, event.payload)
    const run = await prisma.run.findUnique({ where: { id: runId } })
    if (!run) return null
    const eventTerminalState = terminalRunState(event.type)
    if (TERMINAL_RUN_STATES.has(run.state as PersistedRunState) && eventTerminalState !== run.state) return null
    let inserted = false
    try {
    const created = await prisma.$transaction(async (tx) => {
      if (event.eventKey) {
        const existing = await tx.runEvent.findUnique({ where: { runId_eventKey: { runId, eventKey: event.eventKey } } })
        if (existing) return existing
      }
      const completionStatus = event.type === 'run.completed' && event.payload && typeof event.payload === 'object'
        ? String((event.payload as Record<string, unknown>).status ?? '').toLowerCase()
        : ''
      const degradedCompletion = event.type === 'run.completed' && completionStatus === 'degraded'
      const failures = event.type === 'run.completed' ? await this.completionFailures(tx, runId, run.projectId, degradedCompletion, isChatCompletion(event.payload)) : []
      const storedType = failures.length ? 'run.failed' : event.type
      const storedState = failures.length
        ? 'failed'
        : terminalRunState(storedType) ?? (degradedCompletion ? (event.state ?? 'completed') : event.state)
      const storedPayload = failures.length
        ? { code: 'COMPLETION_GATE_FAILED', message: 'Required build evidence is missing or failed.', evidenceFailures: failures }
        : event.payload
      const terminalGuard = terminalRunState(storedType)
        ? Prisma.sql`AND ("state" NOT IN ('completed', 'failed', 'stopped') OR "state" = ${terminalRunState(storedType)})`
        : Prisma.sql`AND "state" NOT IN ('completed', 'failed', 'stopped')`
      const [updated] = await tx.$queryRaw<Array<{ lastEventSeq: number }>>`UPDATE runs SET "lastEventSeq" = "lastEventSeq" + 1, "lastHeartbeatAt" = NOW(), "updatedAt" = NOW()${storedState ? Prisma.sql`, "state" = ${storedState}` : Prisma.empty}${event.phase ? Prisma.sql`, "phase" = ${event.phase}` : Prisma.empty}${TERMINAL_RUN_STATES.has(storedState as PersistedRunState) ? Prisma.sql`, "endedAt" = NOW()` : Prisma.empty} WHERE id = ${runId} ${terminalGuard} RETURNING "lastEventSeq"`
      if (!updated) return null
      await tx.runEvent.create({
        data: {
          runId,
          seq: updated.lastEventSeq,
          eventKey: event.eventKey,
          type: storedType,
          phase: event.phase,
          agent: event.agent,
          payload: storedPayload as Prisma.InputJsonObject,
        },
      })
      inserted = true
      if (storedType === 'run.failed' || event.type === 'preview.failed') {
        await tx.tenantApp.updateMany({
          where: { tenantId: run.projectId, lastRunId: runId },
          data: {
            status: 'failed',
            errorCode: typeof storedPayload.code === 'string' ? storedPayload.code : event.type === 'preview.failed' ? 'PREVIEW_FAILED' : 'BUILD_FAILED',
            errorDetail: typeof storedPayload.message === 'string'
              ? storedPayload.message
              : typeof storedPayload.error === 'string'
                ? storedPayload.error
                : 'The build failed.',
          },
        })
      }
      return tx.runEvent.findUniqueOrThrow({ where: { runId_seq: { runId, seq: updated.lastEventSeq } } })
    }, RUN_EVENT_TRANSACTION_OPTIONS)
    if (inserted) this.runWake.emit(runId)
    return created
    } catch (error) {
      if (event.eventKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await prisma.runEvent.findUnique({ where: { runId_eventKey: { runId, eventKey: event.eventKey } } })
        if (existing) return existing
      }
      throw error
    }
  }

  private async completionFailures(tx: Prisma.TransactionClient, runId: string, projectId: string, allowDegraded = false, chatTurn = false): Promise<string[]> {
    const [events, apps, fileCount, assets] = await Promise.all([
      tx.runEvent.findMany({ where: { runId }, orderBy: { seq: 'asc' }, select: { type: true, payload: true } }),
      tx.tenantApp.findMany({ where: { tenantId: projectId, lastRunId: runId }, select: { status: true, previewUrl: true } }),
      tx.projectFile.count({ where: { projectId, lastRunId: runId } }),
      tx.projectAsset.findMany({ where: { projectId, kind: 'generated_image' }, select: { status: true, sourceUrl: true } }),
    ])
    // A Chat turn is a conversation: it changes nothing, so there is no build to prove. The claim only
    // holds while the agent wrote nothing (no file.written event); a run that wrote files is checked like
    // any build. File rows are not the test: the end-of-turn workspace sync tags every file with the run.
    if (chatTurn && !events.some((item) => item.type === 'file.written')) return []
    const payload = (type: string) => {
      const event = [...events].reverse().find((item) => item.type === type)
      return event?.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
        ? event.payload as Record<string, unknown>
        : null
    }
    const build = payload('build.result')
    const qa = payload('browser.qa')
    const manifest = payload('manifest.verified')
    const preview = payload('preview.ready')
    const app = apps.find((item) => item.status === 'preview_ready' && typeof item.previewUrl === 'string')
    const failures: string[] = []
    if (build?.executed !== true || build.exitCode !== 0) failures.push('build.result must record an executed build with exitCode 0')
    const qaPassed = qa?.status === 'passed' && Array.isArray(qa.consoleErrors) && qa.consoleErrors.length === 0 && Array.isArray(qa.failedRequests) && qa.failedRequests.length === 0 && typeof qa.screenshotPath === 'string' && typeof qa.screenshotBytes === 'number' && Number.isSafeInteger(qa.screenshotBytes) && qa.screenshotBytes > 0 && typeof qa.screenshotSha256 === 'string' && /^[a-f0-9]{64}$/i.test(qa.screenshotSha256)
    // The gateway ran the browser itself and saved the screenshot in the sandbox, so its own passed result stands without a client-side hash.
    const qaPassedFromGateway = qa?.status === 'passed' && qa?.source === 'gateway' && Array.isArray(qa.consoleErrors) && qa.consoleErrors.length === 0 && Array.isArray(qa.failedRequests) && qa.failedRequests.length === 0 && typeof qa.screenshotPath === 'string' && typeof qa.screenshotBytes === 'number' && qa.screenshotBytes > 0
    const qaUnavailable = qa?.status === 'unavailable'
    // The gateway records "unavailable" itself when the sandbox has no browser. That is a platform limit, not an
    // app defect, so it does not need a degraded completion; any other unavailable claim still does.
    const qaUnavailableFromGateway = qaUnavailable && qa?.source === 'gateway'
    // Issues found by the gateway's real browser run are reported to the merchant and the agent; they do not block completion.
    const qaIssuesFromGateway = qa?.status === 'issues' && qa?.source === 'gateway'
    if (!qaPassed && !qaPassedFromGateway && !qaUnavailableFromGateway && !qaIssuesFromGateway && !(allowDegraded && qaUnavailable)) failures.push('browser.qa must record a clean browser result and a saved screenshot')
    if (manifest?.verified !== true || manifest.pagesRouted !== true || manifest.assetsVerified !== true || manifest.packageScriptsValid !== true || !Array.isArray(manifest.mismatches) || manifest.mismatches.length !== 0) failures.push('manifest.verified must confirm routes, referenced assets, package scripts, and a clean workspace diff')
    if (fileCount === 0) failures.push('the run has no persisted file manifest rows')
    if (assets.some((asset) => asset.status === 'generated' && (typeof asset.sourceUrl !== 'string' || !asset.sourceUrl))) failures.push('a generated asset is missing its URL')
    const hasImageFallbackEvent = events.some((event) => {
      if (event.type === 'asset.failed') return true
      if (event.type !== 'asset.updated' || !event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) return false
      const state = (event.payload as Record<string, unknown>).state
      return state === 'fallback' || state === 'failed' || state === 'skipped'
    })
    if (allowDegraded && !qaUnavailable && !hasImageFallbackEvent) failures.push('degraded completion must document a placeholder image or unavailable browser QA')
    if (!preview || preview.status !== 200 || typeof preview.previewUrl !== 'string' || !preview.previewUrl) failures.push('preview.ready must record HTTP 200 and a preview URL')
    if (!app || !app.previewUrl || /[?&](?:preview_)?token=/i.test(app.previewUrl)) failures.push('TenantApp must be preview_ready with a canonical token-free previewUrl')
    return failures
  }

  //Make stop abort in-flight model calls.
   async stop(runId: string, authorization?: string) {
    const run = await prisma.run.findUnique({ where: { id: runId } })
    if (!run) throw new NotFoundException('Run not found.')
    await this.ownerId(run.projectId, authorization)
    const result = await prisma.$transaction(async (tx) => {
      const filesWritten = await tx.projectFile.count({ where: { projectId: run.projectId, lastRunId: runId } })
      const checkpoint = { ...(run.checkpoint && typeof run.checkpoint === 'object' ? run.checkpoint as Record<string, unknown> : {}), stoppedAt: new Date().toISOString(), filesWritten }
      const stopped = await tx.run.update({
        where: { id: runId },
        data: { state: 'stopped', endedAt: new Date(), phase: run.phase, checkpoint },
      })
      const seq = stopped.lastEventSeq + 1
      await tx.runEvent.create({
        data: { runId, seq, type: 'run.stopped', phase: run.phase, payload: { reason: 'user_stop', filesWritten } },
      })
      await this.createWorkspaceSnapshot(tx, run.projectId, runId, 'stopped')
      await tx.run.update({ where: { id: runId }, data: { lastEventSeq: seq } })
      return stopped
    })
    void this.notifyGatewayStop(run.projectId, runId)
    return result
  }

  //Helper to notify the gateway that a run has been stopped, allowing it to abort any in-flight model calls or other processes associated with the run.
  private async notifyGatewayStop(workspaceId: string, runId: string) {
    const base = (process.env.CORE_PUBLIC_URL ?? '').replace(/\/+$/, '')
    const secret = process.env.CORE_SERVICE_SECRET ?? ''
    if (!base || secret.length < 32) { this.logger.warn('Gateway stop notification skipped: gateway URL or service secret is not configured.'); return }
    try {
      const response = await fetch(`${base}/internal/runs/stop`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-core-service-secret': secret },
        body: JSON.stringify({ workspaceId, runId }),
        signal: AbortSignal.timeout(5_000),
      })
      if (!response.ok) this.logger.warn(`Gateway stop notification failed (HTTP ${response.status}).`)
    } catch (error) {
      this.logger.warn(`Gateway stop notification failed: ${error instanceof Error ? error.name : 'unknown'}`)
    }
  }

  async continueRun(runId: string, authorization?: string) {
    const previous = await prisma.run.findUnique({ where: { id: runId } })
    if (!previous) throw new NotFoundException('Run not found.')
    await this.ownerId(previous.projectId, authorization)
    const existing = await prisma.run.findFirst({
      where: { resumesRunId: previous.id, state: { in: ['queued', 'running', 'waiting_for_user', 'stopping', 'paused_no_credits'] } },
      orderBy: { createdAt: 'desc' },
    })
    if (existing) return existing
    let mappedWorkspaceId: string | null = null
    try {
      const workspaceMapping = await prisma.$queryRaw<Array<{ creditWorkspaceId: string | null }>>`
        SELECT "creditWorkspaceId" FROM "Tenant" WHERE "id" = ${previous.projectId} LIMIT 1
      `
      mappedWorkspaceId = workspaceMapping[0]?.creditWorkspaceId ?? null
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
      if (code !== '42703') throw error
    }
    return prisma.run.create({ data: {
      projectId: previous.projectId,
      workspaceId: mappedWorkspaceId ?? previous.workspaceId,
      userId: previous.userId,
      state: 'queued',
      ...(previous.checkpoint !== null ? { checkpoint: previous.checkpoint as Prisma.InputJsonValue } : {}),
      resumesRunId: previous.id,
    } })
  }

  async reaper() {
    // Keep the sweep bounded. A burst of interactive transactions can exhaust
    // Prisma's pool and used to take down the whole API process.
    // Browser timers can be throttled during tab suspension or a brief API/Core
    // reconnect. Give the dashboard enough time to reattach before declaring
    // the worker lost. Runs waiting for a person have no worker lease to reap.
    // Core may be waiting on a slow model/provider or recovering a websocket.
    // Keep a generous floor so a short regional/network interruption does not
    // mark a live build as lost before the dashboard can reconnect.
    const ttlSeconds = runStalenessSeconds(
      process.env.RUN_STALE_TTL_SECONDS ?? process.env.RUN_LEASE_TTL_SECONDS,
    )
    const cutoff = new Date(Date.now() - ttlSeconds * 1000)
    const staleHeartbeat = {
      OR: [
        { lastHeartbeatAt: { lt: cutoff } },
        { updatedAt: { lt: cutoff } },
      ],
    }
    const stale = await prisma.run.findMany({
      where: { state: { in: ['queued', 'running', 'stopping'] }, ...staleHeartbeat },
      orderBy: { updatedAt: 'asc' },
      take: 50,
    })
    let reaped = 0
    for (const run of stale) {
      const disposition = staleRunDisposition(run)
      if (!disposition) continue
      const reason = disposition.state === 'failed'
        ? `Preview verification made no progress for ${ttlSeconds} seconds.`
        : 'Worker lease expired; checkpoint preserved.'
      const claimed = await prisma.$transaction(async (tx) => {
        // Re-check in the transaction so a concurrent heartbeat or another API
        // instance's reaper cannot interrupt a live run or emit duplicate events.
        const result = await tx.run.updateMany({
          where: { id: run.id, state: { in: ['queued', 'running', 'stopping'] }, ...staleHeartbeat },
          data: {
            state: disposition.state,
            endedAt: new Date(),
            error: {
              code: disposition.state === 'failed' ? 'RUN_STALE_VERIFYING' : 'LEASE_EXPIRED',
              reason,
            },
          },
        })
        if (result.count === 0) return false
        const interrupted = await tx.run.update({ where: { id: run.id }, data: { lastEventSeq: { increment: 1 } } })
        await tx.runEvent.create({ data: {
          runId: run.id,
          seq: interrupted.lastEventSeq,
          type: disposition.type,
          phase: run.phase,
          payload: {
            code: disposition.state === 'failed' ? 'RUN_STALE_VERIFYING' : 'LEASE_EXPIRED',
            reason,
            message: reason,
            ttlSeconds,
          },
        } })
        if (disposition.state === 'interrupted') {
          await this.createWorkspaceSnapshot(tx, run.projectId, run.id, 'interrupted')
        } else {
          await tx.tenantApp.updateMany({
            where: { tenantId: run.projectId, lastRunId: run.id },
            data: { status: 'failed', errorCode: 'RUN_STALE_VERIFYING', errorDetail: reason },
          })
        }
        return true
      })
      if (claimed) reaped += 1
    }
    return reaped
  }

  private async sweepIfDue(minGapMs = 30_000) {
    if (Date.now() - this.lastSweepAt < minGapMs) return false
    this.lastSweepAt = Date.now()
    await this.runReaperSafely()
    return true
  }

  private async runReaperSafely() {
    if (this.reaperRunning) return
    this.reaperRunning = true
    try {
      const count = await this.reaper()
      if (count > 0) this.logger.warn(`Marked ${count} stale run(s) interrupted.`)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.logger.error(`Run lease sweep failed; API remains available: ${detail}`)
    } finally {
      this.reaperRunning = false
    }
  }

  stream(runId: string, authorization: string | undefined, after: number): Observable<MessageEvent> {
    return new Observable<MessageEvent>((observer) => {
      let cursor = after
      let closed = false
      let pulse = 0
      let polling = false
      let pollAgain = false
      let completedAt: number | undefined
      const poll = async () => {
        if (closed) return
        if (polling) {
          pollAgain = true
          return
        }
        polling = true
        pulse += 1
        try {
          if (cursor === after && pulse === 1) {
            await this.ownerIdForRun(runId, authorization)
          }
          const run = await prisma.run.findUnique({
            where: { id: runId },
            include: { events: { where: { seq: { gt: cursor } }, orderBy: { seq: 'asc' } } },
          })
          if (!run) {
            observer.error(new NotFoundException('Run not found.'))
            return
          }
          for (const event of run.events) {
            cursor = event.seq
            if (event.type === 'manifest.verified' && (event.payload as { verified?: unknown } | null)?.verified !== true) continue
            const type = workflowEventType(event.type)
            const payload = workflowPayload(event.type, event.payload)
            if (event.type === 'agent.narration' && typeof payload.summary !== 'string') continue
            const phase = workflowPhase(event.type, event.phase)
            const sourcePayload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
              ? { ...(event.payload as Record<string, unknown>) }
              : event.payload
            if (sourcePayload && typeof sourcePayload === 'object') delete (sourcePayload as Record<string, unknown>).coreFrameDiagnostics
            observer.next({
              id: String(event.seq),
              type: 'run-event',
              data: {
                runId,
                seq: event.seq,
                ts: sourcePayload && typeof sourcePayload === 'object' && typeof (sourcePayload as Record<string, unknown>).emittedAt === 'string'
                  ? (sourcePayload as Record<string, unknown>).emittedAt as string
                  : event.ts.toISOString(),
                phase,
                type,
                actor: event.agent === 'planner' || event.agent === 'builder' ? event.agent : 'supervisor',
                payload,
                // Preserve the source event additively for rich activity renderers and replay.
                eventKey: event.eventKey,
                sourceType: event.type,
                sourcePhase: event.phase,
                sourceAgent: event.agent,
                sourcePayload,
              },
            })
          }
          if (run.state === 'completed') {
            completedAt ??= Date.now()
            const previewSettled = run.events.some((event) => event.type === 'preview.ready' || event.type === 'preview.failed')
            if (previewSettled || Date.now() - completedAt >= COMPLETED_PREVIEW_GRACE_MS) observer.complete()
          } else if (run.state === 'failed' || run.state === 'stopped') {
            observer.complete()
          }
        } catch (error) {
          observer.error(error)
        } finally {
          polling = false
          if (pollAgain && !closed) {
            pollAgain = false
            void poll()
          }
        }
      }
      void poll()
      const wake = () => void poll()
      this.runWake.on(runId, wake)
      // Writes wake this stream immediately (runWake); the timer is only a safety net for a missed wake,
      // so it is slow. The heartbeat keeps the connection alive without touching the database.
      const timer = setInterval(() => void poll(), STREAM_SAFETY_POLL_MS)
      const heartbeat = setInterval(() => { if (!closed) observer.next({ type: 'heartbeat', data: { ts: new Date().toISOString(), cursor } }) }, STREAM_HEARTBEAT_MS)
      return () => {
        closed = true
        clearInterval(timer)
        clearInterval(heartbeat)
        this.runWake.off(runId, wake)
      }
    })
  }

  private async ownerIdForRun(runId: string, authorization?: string) {
    const run = await prisma.run.findUnique({ where: { id: runId }, select: { projectId: true } })
    if (!run) throw new NotFoundException('Run not found.')
    await this.ownerId(run.projectId, authorization)
  }

  private async createWorkspaceSnapshot(tx: Prisma.TransactionClient, projectId: string, runId: string, kind: 'final' | 'stopped' | 'interrupted') {
    const files = await tx.projectFile.findMany({ where: { projectId }, select: { path: true, contentHash: true } })
    const manifest = Object.fromEntries(files.map((file) => [file.path, file.contentHash]))
    await tx.projectSnapshot.create({
      data: {
        projectId,
        runId,
        label: kind === 'final' ? 'Build completed' : kind === 'stopped' ? 'Build stopped' : 'Build interrupted',
        kind,
        manifest,
      },
    })
  }

  async files(projectId: string, authorization?: string) {
    await this.ownerId(projectId, authorization)
    return prisma.projectFile.findMany({ where: { projectId }, orderBy: { path: 'asc' } })
  }

  /** What a run cost and how long it worked, for the "..." menu under the agent's message. */
  async usage(runId: string, authorization?: string) {
    const run = await prisma.run.findUnique({ where: { id: runId }, select: { projectId: true, state: true, startedAt: true, endedAt: true } })
    if (!run) throw new NotFoundException('Run not found.')
    await this.ownerId(run.projectId, authorization)
    const rows = await prisma.userCreditLedger.findMany({ where: { runId, kind: 'usage' }, select: { delta: true, meta: true } })
    let credits = 0
    let imageCredits = 0
    for (const row of rows) {
      credits += -row.delta
      const items = (row.meta as { items?: Array<{ role?: string; calls: number; tokensIn: number; tokensOut: number; cachedTokensIn?: number }> } | null)?.items
      if (!Array.isArray(items)) continue
      for (const item of items) if (item.role === 'image') imageCredits += runItemCost(item as Parameters<typeof runItemCost>[0])
    }
    // Merchant credits, one decimal, matching the balance the merchant sees.
    return { credits: toUserCredits(credits), imageCredits: toUserCredits(imageCredits), state: run.state, startedAt: run.startedAt, endedAt: run.endedAt }
  }

  /** A thumbs up or down on one agent message. Stored as a run event (replacing an earlier rating), so no table is needed. */
  async feedback(runId: string, body: { messageKey?: string; rating?: string | null }, authorization?: string) {
    const messageKey = String(body?.messageKey ?? '').replace(/[^A-Za-z0-9:_-]/g, '').slice(0, 80)
    if (!messageKey) throw new BadRequestException('A message key is required.')
    const rating = body?.rating === 'up' || body?.rating === 'down' ? body.rating : null
    await this.ownerIdForRun(runId, authorization)
    const eventKey = `feedback:${messageKey}`
    return prisma.$transaction(async (tx) => {
      const existing = await tx.runEvent.findUnique({ where: { runId_eventKey: { runId, eventKey } } })
      if (existing) {
        await tx.runEvent.update({ where: { id: existing.id }, data: { payload: { rating, messageKey } } })
        return { recorded: true }
      }
      const last = await tx.runEvent.findFirst({ where: { runId }, orderBy: { seq: 'desc' }, select: { seq: true } })
      const seq = (last?.seq ?? 0) + 1
      await tx.runEvent.create({ data: { runId, seq, eventKey, type: 'user.feedback', phase: 'ready', agent: 'user', payload: { rating, messageKey } } })
      await tx.run.update({ where: { id: runId }, data: { lastEventSeq: seq } })
      return { recorded: true }
    }, RUN_EVENT_TRANSACTION_OPTIONS)
  }

  async snapshots(projectId: string, authorization?: string) {
    await this.ownerId(projectId, authorization)
    return prisma.projectSnapshot.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' } })
  }

  async restore(projectId: string, authorization?: string) {
    await this.ownerId(projectId, authorization)
    const [snapshot, files, activeRun, tenant, latestApp] = await Promise.all([
      prisma.projectSnapshot.findFirst({ where: { projectId }, orderBy: { createdAt: 'desc' } }),
      prisma.projectFile.findMany({ where: { projectId }, orderBy: { path: 'asc' } }),
      prisma.run.findFirst({
        where: { projectId, state: { in: ['queued', 'running', 'waiting_for_user', 'stopping', 'paused_no_credits', 'stopped', 'interrupted', 'failed', 'completed'] } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, state: true, phase: true, workspaceId: true, startedAt: true, endedAt: true },
      }),
      prisma.tenant.findUnique({ where: { id: projectId }, select: { heroSnapshotUrl: true } }),
      prisma.tenantApp.findFirst({ where: { tenantId: projectId }, orderBy: { createdAt: 'desc' }, select: { heroSnapshotUrl: true, lastPushedSha: true, lastCommitSha: true } }),
    ])

    const hasDurableSave = Boolean(snapshot || latestApp?.lastPushedSha || latestApp?.lastCommitSha)
    const saveState = hasDurableSave
      ? 'saved'
      : activeRun && ['queued', 'running', 'waiting_for_user', 'stopping', 'paused_no_credits'].includes(activeRun.state)
        ? 'restoring'
        : 'unsaved'

    const lastSavePointSha = latestApp?.lastPushedSha ?? latestApp?.lastCommitSha ?? snapshot?.runId ?? null
    const heroUrl = latestApp?.heroSnapshotUrl ?? tenant?.heroSnapshotUrl ?? null
    const replayRunId = activeRun?.id ?? snapshot?.runId ?? null
    const checkpointRows = snapshot
      ? await prisma.projectSnapshot.findMany({
          where: { projectId },
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { id: true, runId: true, label: true, kind: true, createdAt: true },
        })
      : []

    return {
      saveState,
      lastSavePointSha,
      heroUrl,
      replay: {
        runId: replayRunId,
        eventsUrl: replayRunId ? `/api/v5/runs/${replayRunId}/events` : null,
        checkpoints: checkpointRows,
      },
      sandbox: {
        state: activeRun
          ? ['queued', 'running', 'waiting_for_user', 'stopping', 'paused_no_credits'].includes(activeRun.state)
            ? 'running'
            : 'waking'
          : 'absent',
        runId: activeRun?.id ?? null,
        workspaceId: activeRun?.workspaceId ?? null,
      },
      snapshot,
      files,
    }
  }
}
