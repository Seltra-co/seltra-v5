// seltra-web/frontend/lib/builder/run-events.ts
export type WorkflowPhase = 'planning' | 'awaiting_approval' | 'preparing' | 'building' | 'verifying' | 'ready' | 'failed'
export type WorkflowEventType = 'phase_changed' | 'status' | 'task_updated' | 'file_written' | 'asset_updated' | 'preview_state' | 'message' | 'error'

export type WorkflowEvent = {
  runId: string
  seq: number
  ts: string
  phase: WorkflowPhase
  type: WorkflowEventType
  actor?: 'planner' | 'builder' | 'supervisor'
  payload: Record<string, unknown>
  /** Original persisted control-plane event data, added without changing legacy fields. */
  eventKey?: string | null
  sourceType?: string
  sourcePhase?: string | null
  sourceAgent?: string | null
  sourcePayload?: unknown
  trimmedTerminalLines?: number
  /** Browser-originated event shown before its persisted sequence is assigned. */
  pending?: boolean
}

function capTerminalHistory(events: WorkflowEvent[], previousHidden = 0): WorkflowEvent[] {
  const terminal = events.filter((event) => event.sourceType === 'terminal.output')
  const excess = Math.max(0, terminal.length - 2000)
  const keep = new Set(terminal.slice(-2000).map((event) => `${event.runId}:${event.seq}`))
  const result = events.filter((event) => event.sourceType !== 'terminal.output' || keep.has(`${event.runId}:${event.seq}`))
  const hidden = previousHidden + excess
  if (result.length && hidden) result[result.length - 1] = { ...result[result.length - 1], trimmedTerminalLines: hidden }
  return result
}

export function isWorkflowEvent(value: unknown): value is WorkflowEvent {
  if (!value || typeof value !== 'object') return false
  const event = value as Partial<WorkflowEvent>
  return typeof event.runId === 'string' && Number.isSafeInteger(event.seq) && (event.seq ?? 0) > 0 &&
    typeof event.ts === 'string' && ['planning', 'awaiting_approval', 'preparing', 'building', 'verifying', 'ready', 'failed'].includes(event.phase ?? '') &&
    (event.actor === undefined || ['planner', 'builder', 'supervisor'].includes(event.actor)) &&
    ['phase_changed', 'status', 'task_updated', 'file_written', 'asset_updated', 'preview_state', 'message', 'error'].includes(event.type ?? '') &&
    Boolean(event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload))
}

export function restoreWorkflowEvents(runId: string, events: Array<{ seq: number; ts: string; type: string; phase?: string | null; agent?: string | null; eventKey?: string | null; payload?: unknown }>): WorkflowEvent[] {
  const phaseFor = (phase: string | null | undefined): WorkflowPhase => {
    if (phase === 'awaiting_approval') return 'awaiting_approval'
    if (phase === 'preparing') return 'preparing'
    if (phase === 'verifying' || phase === 'verify') return 'verifying'
    if (phase === 'ready' || phase === 'completed') return 'ready'
    if (phase === 'failed') return 'failed'
    if (phase === 'planning') return 'planning'
    return 'building'
  }
  return capTerminalHistory([...events].sort((left, right) => left.seq - right.seq).map((event) => ({
    runId, seq: event.seq, ts: event.ts, phase: phaseFor(event.phase), type: 'status' as const,
    actor: event.agent === 'planner' || event.agent === 'builder' ? event.agent : 'supervisor', payload: {},
    eventKey: event.eventKey, sourceType: event.type, sourcePhase: event.phase, sourceAgent: event.agent, sourcePayload: event.payload,
  })))
}

/** Applies replayed/live events exactly once while tolerating late delivery and filtered seqs. */
export function applyWorkflowEvent(current: WorkflowEvent[], incoming: WorkflowEvent): WorkflowEvent[] {
  const sameRun = current.filter((event) => event.runId === incoming.runId)
  const latest = current.at(-1)
  if (latest && latest.runId !== incoming.runId) {
    if ((Date.parse(incoming.ts) || 0) < (Date.parse(latest.ts) || 0)) {
      if (process.env.NODE_ENV !== 'production') console.debug('[run-activity] dropped late event from older run', { incomingRunId: incoming.runId, latestRunId: latest.runId, seq: incoming.seq })
      return current
    }
    return capTerminalHistory([incoming])
  }
  const optimisticIndex = incoming.eventKey ? sameRun.findIndex((event) => event.pending && event.eventKey === incoming.eventKey) : -1
  if (optimisticIndex >= 0) {
    const replaced = sameRun.map((event, index) => index === optimisticIndex ? incoming : event)
    return capTerminalHistory(replaced.sort((left, right) => left.seq - right.seq))
  }
  if (sameRun.some((event) => event.seq === incoming.seq || (incoming.eventKey && event.eventKey === incoming.eventKey))) return current
  const previousHidden = sameRun.at(-1)?.trimmedTerminalLines ?? 0
  return capTerminalHistory([...sameRun, incoming].sort((left, right) => left.seq - right.seq), previousHidden)
}

export function lastWorkflowSeq(events: WorkflowEvent[]) {
  return events.at(-1)?.seq ?? 0
}
