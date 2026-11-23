export type OrbState = 'working' | 'searching' | 'solving' | 'listening' | 'composing' | 'shaping'
export type AgentPhase = 'idle' | 'waiting' | 'searching' | 'solving' | 'composing' | 'shaping' | 'working' | 'done' | 'error'

export type Activity = {
  phase: AgentPhase
  orb: OrbState | null
  label: string
  detail?: string
  startedAt: number
  lastEventAt: number
}

export type CoreActivity = Activity & {
  id: string
  status: 'running' | 'done' | 'failed'
  group?: string
  count?: number
}

type CorePayload = Record<string, unknown> & {
  eventName?: string
  properties?: Record<string, unknown>
  message?: string
  error?: string
  code?: string
  toolName?: string
  tool?: string
  path?: string
  filePath?: string
  slot?: string
  pendingCount?: number
  part?: { type?: string; text?: string }
  type?: string
  ok?: boolean
  outcome?: string
}

const string = (value: unknown) => typeof value === 'string' ? value : undefined
const tail = (value?: unknown) => typeof value === 'string' ? value.split(/[\\/]/).slice(-2).join('/') : undefined
const eventTime = (payload: CorePayload, fallback: number) => {
  const value = payload.ts ?? payload.timestamp ?? payload.at ?? payload.startedAt
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function activity(phase: AgentPhase, label: string, at: number, detail?: string, status: CoreActivity['status'] = 'running', group?: string): CoreActivity {
  return { id: `${phase}:${at}:${label}`, phase, orb: phase === 'idle' || phase === 'waiting' || phase === 'done' || phase === 'error' ? null : phase, label, ...(detail ? { detail } : {}), startedAt: at, lastEventAt: at, status, ...(group ? { group } : {}), ...(group ? { count: 1 } : {}) }
}

/** Folds one actual Core frame into an activity row. Unrecognized frames are ignored. */
export function coreFrameActivity(channel?: string, rawPayload?: unknown, receivedAt = Date.now()): CoreActivity | null {
  const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload as CorePayload : {}
  const at = eventTime(payload, receivedAt)
  const eventName = payload.eventName ?? string(payload.name) ?? ''
  const eventPath = tail(payload.filePath ?? payload.path ?? payload.properties?.filePath ?? payload.properties?.path)
  const eventMessage = string(payload.message) ?? string(payload.error) ?? string(payload.reason)

  if (channel === 'run.waiting_for_user') return activity('waiting', 'Waiting for your approval or answer', at, eventMessage, 'running')
  if (channel === 'run.worker.completed' || channel === 'preview.ready' || channel === 'chat:response:end') return activity('done', 'Completed', at, undefined, 'done')
  if (channel === 'image-generation:presentation') {
    const slot = string(payload.slot) ?? string(payload.assetSlot)
    if (payload.type === 'failed' || payload.status === 'failed' || payload.state === 'failed') return activity('error', string(payload.code) ? `${payload.code}: ${eventMessage ?? 'Image generation failed'}` : eventMessage ?? 'Image generation failed', at, slot ? `slot: ${slot}` : undefined, 'failed')
    return activity('shaping', 'Creating image', at, [slot ? `slot: ${slot}` : undefined, typeof payload.pendingCount === 'number' ? `${payload.pendingCount} pending` : undefined].filter(Boolean).join(' · ') || undefined)
  }
  if (channel === 'telemetry:event') {
    if (/_retry$|:retry$/.test(eventName)) return activity('error', 'Retrying edit', at, eventPath ?? string(payload.properties?.filePath) ?? eventName, 'failed')
    if (/^local_agent:(search_replace|write|edit)(?:[:_][\w-]+)?(?::|_)?success$/.test(eventName)) return activity('working', eventPath ? `Editing ${eventPath}` : 'Editing files', at, eventPath, 'done', 'edit')
    if (/^local_agent:.*(?:_failed|:error)$/.test(eventName)) return activity('error', string(payload.code) ? `${payload.code}: ${eventMessage ?? eventName}` : eventMessage ?? eventName, at, eventPath, 'failed')
    return null
  }
  if (channel === 'agent-tool:file-written') return activity('working', eventPath ? `Editing ${eventPath}` : 'Editing files', at, eventPath, 'done', 'edit')
  if (channel === 'distributed-machine:operation-outcome' && payload.ok === false) return activity('error', string(payload.code) ? `${payload.code}: ${eventMessage ?? 'Operation failed'}` : eventMessage ?? 'Operation failed', at, undefined, 'failed')
  if (channel?.endsWith('.failed') || payload.ok === false || payload.outcome === 'failed') return activity('error', string(payload.code) ? `${payload.code}: ${eventMessage ?? 'Operation failed'}` : eventMessage ?? 'Operation failed', at, undefined, 'failed')
  if (channel === 'chat:response:chunk') {
    const partType = string(payload.part?.type) ?? string(payload.type)
    if (partType === 'reasoning' || partType === 'thinking') return activity('solving', 'Reasoning', at)
    if (partType === 'text') return activity('composing', 'Writing response', at)
  }
  // Tool start/finish, heartbeat and todo frames are rendered from the persisted run
  // events; folding them in here only produced rows labelled with the raw channel name.
  if (channel?.startsWith('agent-tool:') && !string(payload.toolName) && !string(payload.tool)) return null
  if (/tool|search|read|list|grep/i.test(channel ?? '')) {
    const toolName = string(payload.toolName) ?? string(payload.tool) ?? channel ?? 'Tool'
    return activity(/search|read|list|grep/i.test(toolName) ? 'searching' : 'working', toolName, at, string(payload.path) ?? string(payload.query))
  }
  if (/preview\.(restoring|installing|starting|probing)|deps\.installing|server\.starting/.test(channel ?? '')) return activity('working', channel!, at, eventMessage)
  return null
}

export function deriveAgentActivity(events: ReadonlyArray<{ channel?: string; payload?: unknown; at?: number }>, now = Date.now()): Activity {
  let latest: CoreActivity | null = null
  for (const event of events) {
    const next = coreFrameActivity(event.channel, event.payload, event.at ?? now)
    if (next) latest = next
  }
  if (!latest) return { phase: 'working', orb: 'working', label: 'Working', startedAt: now, lastEventAt: now }
  return { phase: latest.phase, orb: latest.orb, label: latest.label, ...(latest.detail ? { detail: latest.detail } : {}), startedAt: latest.startedAt, lastEventAt: latest.lastEventAt }
}

export function mergeCoreActivity(list: CoreActivity[], item: CoreActivity): CoreActivity[] {
  const last = list[list.length - 1]
  if (item.group === 'edit' && last?.group === 'edit') {
    const count = (last.count ?? 1) + (item.count ?? 1)
    return [...list.slice(0, -1), { ...last, count, label: `Edited ${count} files`, detail: `latest: ${item.detail ?? last.detail ?? 'unknown path'}`, lastEventAt: item.lastEventAt }]
  }
  // Repeated frames for the same event (same phase, timestamp and label) share
  // an id; update that row instead of appending a duplicate React key.
  const existing = list.findIndex((entry) => entry.id === item.id)
  if (existing !== -1) return list.map((entry, index) => index === existing ? { ...entry, ...item } : entry)
  return [...list.slice(-99), item]
}
