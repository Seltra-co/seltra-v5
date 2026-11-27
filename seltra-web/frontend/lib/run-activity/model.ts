import { z } from 'zod'

export const RunRecordSchema = z.object({
  id: z.string().optional(), runId: z.string(), seq: z.number().int().nonnegative(),
  eventKey: z.string().nullable().optional(), ts: z.string(), type: z.string(),
  phase: z.string().nullable().optional(), agent: z.string().nullable().optional(), payload: z.unknown(),
}).passthrough()

export type RunRecord = z.infer<typeof RunRecordSchema>
export type ActivityRecord = RunRecord & { payload: Record<string, unknown> }

export function parsePayload(payload: unknown): Record<string, unknown> {
  let value = payload
  if (typeof value === 'string') {
    try { value = JSON.parse(value) as unknown } catch { return { _invalidPayload: true } }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { _invalidPayload: true }
  return value as Record<string, unknown>
}

export function normalizeRunRecord(value: unknown): ActivityRecord | null {
  const parsed = RunRecordSchema.safeParse(value)
  if (!parsed.success) return null
  return { ...parsed.data, payload: parsePayload(parsed.data.payload) }
}

export function mergeRunRecords(current: ActivityRecord[], incoming: ActivityRecord | ActivityRecord[]): ActivityRecord[] {
  const values = Array.isArray(incoming) ? incoming : [incoming]
  const keys = new Set(current.map((item) => item.eventKey ?? `${item.runId}:${item.seq}`))
  const merged = [...current]
  for (const item of values) {
    const key = item.eventKey ?? `${item.runId}:${item.seq}`
    if (keys.has(key)) continue
    keys.add(key)
    merged.push(item)
  }
  const ordered = merged.sort((a, b) => a.seq - b.seq)
  const terminal = ordered.filter((item) => item.type === 'terminal.output')
  if (terminal.length <= 2000) return ordered
  const keepTerminalKeys = new Set(terminal.slice(-2000).map((item) => item.eventKey ?? `${item.runId}:${item.seq}`))
  return ordered.filter((item) => item.type !== 'terminal.output' || keepTerminalKeys.has(item.eventKey ?? `${item.runId}:${item.seq}`))
}

const phaseNames: Record<string, string> = { verifying: 'verify', building: 'build' }
export function canonicalPhase(phase: string | null | undefined) { return phase ? phaseNames[phase] ?? phase : null }

export type ActivityStatus = 'preparing' | 'running' | 'waiting_for_user' | 'interrupted' | 'resuming' | 'finished_with_issues' | 'completed' | 'failed' | 'cancelled'
export function deriveRunStatus(events: ActivityRecord[]): ActivityStatus {
  const last = events.at(-1)
  if (events.some((event) => event.type === 'run.cancelled' || event.type === 'run.stopped')) return 'cancelled'
  if (events.some((event) => event.type === 'run.failed')) return 'failed'
  const waiting = events.map((event) => event.type).lastIndexOf('run.waiting_for_user')
  if (waiting >= 0 && waiting === events.length - 1) {
    const request = events[waiting].payload.requestId
    const resolved = events.some((event) => event.type === 'blueprint.approved' && (!request || event.payload.requestId === request)) || events.slice(waiting + 1).some((event) => !['run.waiting_for_user'].includes(event.type))
    if (!resolved) return 'waiting_for_user'
  }
  if (events.some((event) => event.type === 'run.worker.completed' || event.type === 'run.completed')) {
    const todos = [...events].reverse().find((event) => event.type === 'step.progress' && Array.isArray(event.payload.todos))?.payload.todos
    const incomplete = Array.isArray(todos) && todos.some((todo) => !todo || typeof todo !== 'object' || (todo as Record<string, unknown>).status !== 'completed')
    const previewFailed = events.some((event) => event.type === 'preview.failed')
    // The backend only records run.completed (outcome "completed") after its completion gate passed: a verified
    // build, a clean file manifest and a live preview. An agent that forgot to tick its own checklist must not
    // override that, or a finished store never shows as done.
    const verifiedComplete = events.some((event) => event.type === 'run.completed' && event.payload.outcome === 'completed')
    return (incomplete && !verifiedComplete) || previewFailed ? 'finished_with_issues' : 'completed'
  }
  const interrupted = events.map((event) => event.type).lastIndexOf('run.interrupted')
  if (interrupted >= 0 && interrupted === events.length - 1) return 'interrupted'
  if (interrupted >= 0 && interrupted < events.length - 1) return 'resuming'
  return last ? 'running' : 'preparing'
}

export function summarizeActivity(events: ActivityRecord[]) {
  const latestTodos = [...events].reverse().find((event) => event.type === 'step.progress' && Array.isArray(event.payload.todos))
  const todos = (latestTodos?.payload.todos as Array<Record<string, unknown>> | undefined) ?? []
  const slots = new Map<string, Record<string, unknown>>()
  let attempts = 0
  let failures = 0
  for (const event of events) {
    const p = event.payload
    if (event.type === 'asset.updated' || event.type === 'asset.generated' || event.type === 'asset.failed') slots.set(typeof p.slot === 'string' ? p.slot : 'asset', p)
    if (event.type === 'image.generation') { attempts++; if (p.status === 'failed' || p.state === 'failed' || p.type === 'failed') failures++ }
  }
  const retryEvents = events.filter((event) => event.type === 'edit.retry')
  const retryPaths = [...new Set(retryEvents.map((event) => event.payload.path).filter((path): path is string => typeof path === 'string'))]
  const retryGroups: Array<{ count: number; paths: string[]; startedAt: string }> = []
  for (const event of retryEvents) {
    const previous = retryGroups.at(-1)
    const elapsed = previous ? Date.parse(event.ts) - Date.parse(previous.startedAt) : Number.POSITIVE_INFINITY
    if (!previous || !Number.isFinite(elapsed) || elapsed > 10_000) retryGroups.push({ count: 1, paths: typeof event.payload.path === 'string' ? [event.payload.path] : [], startedAt: event.ts })
    else { previous.count++; if (typeof event.payload.path === 'string' && !previous.paths.includes(event.payload.path)) previous.paths.push(event.payload.path) }
  }
  const latest = events.at(-1)
  return { todos, todoDone: todos.filter((todo) => todo.status === 'completed').length, slots: [...slots.entries()], attempts, failures, retryCount: retryEvents.length, retryPaths, retryGroups, latest, status: deriveRunStatus(events) }
}

export function groupToolCalls(events: ActivityRecord[]) {
  const calls = new Map<string, { id: string; event: ActivityRecord; started: boolean }>()
  for (const event of events) {
    if (event.type !== 'tool.started' && event.type !== 'tool.finished') continue
    const id = typeof event.payload.toolCallId === 'string' ? event.payload.toolCallId : `${event.runId}:${event.seq}`
    const previous = calls.get(id)
    calls.set(id, {
      id,
      event: previous ? { ...previous.event, ...event, payload: { ...previous.event.payload, ...event.payload } } : event,
      started: event.type === 'tool.started' && !previous,
    })
  }
  return [...calls.values()]
}

export function groupQuestionnaires(events: ActivityRecord[]) {
  const groups = new Map<string, { requestId: string; questions: unknown[]; answered: ActivityRecord[]; skipped: boolean }>()
  for (const event of events) {
    if (!event.type.startsWith('questionnaire.')) continue
    const requestId = typeof event.payload.requestId === 'string' ? event.payload.requestId : `questionnaire-${event.seq}`
    if (event.type === 'questionnaire.requested') {
      const questions = Array.isArray(event.payload.questions) ? event.payload.questions : Array.isArray(event.payload.questionnaire) ? event.payload.questionnaire : Array(Number(event.payload.questionCount) || 0).fill(null)
      groups.set(requestId, { requestId, questions, answered: groups.get(requestId)?.answered ?? [], skipped: groups.get(requestId)?.skipped ?? false })
    } else {
      const group = groups.get(requestId) ?? { requestId, questions: [], answered: [], skipped: false }
      if (event.type === 'questionnaire.answered') group.answered.push(event)
      if (event.type === 'questionnaire.skipped') group.skipped = true
      groups.set(requestId, group)
    }
  }
  return [...groups.values()]
}

export function elapsedActiveMs(events: ActivityRecord[], now = Date.now()) {
  let started: number | undefined
  let total = 0
  let paused = false
  let terminal = false
  for (const event of events) {
    if (terminal) break
    const time = Date.parse(event.ts)
    if (!Number.isFinite(time)) continue
    if (event.type === 'run.started' && started === undefined) { started = time; paused = false }
    else if (event.type === 'run.worker.completed' || event.type === 'run.completed' || event.type === 'run.failed' || event.type === 'run.cancelled' || event.type === 'run.stopped') { if (started !== undefined && !paused) total += Math.max(0, time - started); started = undefined; paused = true; terminal = true }
    else if (event.type === 'run.interrupted' || event.type === 'run.waiting_for_user') { if (started !== undefined && !paused) total += Math.max(0, time - started); paused = true; started = undefined }
    else if (paused) { started = time; paused = false }
  }
  if (started !== undefined && !paused) total += Math.max(0, now - started)
  return total
}
