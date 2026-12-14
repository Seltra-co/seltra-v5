const knownChannels = new Set([
  'telemetry:event',
  'window:query-invalidations',
  'distributed-machine:operation-outcome',
  'app:output',
  'agent-tool:file-written',
  'agent-tool:build-result',
  'agent-tool:browser-qa',
  'agent-tool:todos-update',
  'agent-tool:run-activity',
  'image-generation:presentation',
  'app-blueprint:update',
  'app-blueprint:visuals-update',
  'app-blueprint:approved',
  'user-input:requested',
  'user-input:settled',
  'web:session',
  'chat:response:chunk',
  'chat:response:end',
  'chat:response:error',
  'distributed-machine:snapshot',
  'plan:update',
])

export function isKnownCoreChannel(channel) {
  return typeof channel === 'string' && (knownChannels.has(channel) || channel.startsWith('chat:stream:'))
}

/**
 * The text of a Plan-mode plan (`plan:update` from write_plan), shown as the assistant's reply. Empty when the
 * payload carries no plan.
 */
export function planUpdateText(payload) {
  const value = payload !== null && typeof payload === 'object' ? payload : {}
  const plan = typeof value.plan === 'string' ? value.plan.trim() : ''
  if (!plan) return ''
  const title = typeof value.title === 'string' ? value.title.trim() : ''
  const summary = typeof value.summary === 'string' ? value.summary.trim() : ''
  const startsWithTitle = title && plan.replace(/^#+\s*/, '').startsWith(title)
  return [title && !startsWithTitle ? `## ${title}` : '', summary && !plan.includes(summary) ? summary : '', plan].filter(Boolean).join('\n\n')
}

/** The reply with the plan after it, once: a plan already in the reply is not added again. */
export function withPlanText(reply, planText) {
  const text = String(reply ?? '').trimEnd()
  if (!planText || text.includes(planText)) return text
  return text ? `${text}\n\n${planText}` : planText
}

export function parseCoreEventFrame(source) {
  const parsed = JSON.parse(source)
  const frame = parsed !== null && typeof parsed === 'object' ? parsed : undefined
  const channel = typeof frame?.channel === 'string' && frame.channel.length > 0
    ? frame.channel
    : undefined
  const payload = frame && Object.prototype.hasOwnProperty.call(frame, 'payload')
    ? frame.payload
    : parsed
  return { channel, payload }
}

export function projectCoreEvent(channel, payload) {
  let serialized
  try {
    serialized = typeof payload === 'string' ? payload : JSON.stringify(payload)
  } catch {
    serialized = String(payload)
  }
  return {
    title: channel
      ? `Core event · ${channel}`
      : 'Core event · frame without a channel',
    payload: (serialized || 'No payload').slice(0, 500),
  }
}

export function createCoreFrameRingBuffer(limit = 50) {
  const frames = []
  return {
    push(source, channel, timestamp = new Date().toISOString()) {
      const normalizedChannel = typeof channel === 'string' ? channel.slice(0, 100) : null
      const frame = {
        channel: normalizedChannel,
        bytes: new TextEncoder().encode(source).byteLength,
        timestamp,
      }
      if (!(normalizedChannel?.startsWith('chat:') && normalizedChannel.includes('chunk'))) {
        frame.preview = source.slice(0, 100)
      }
      frames.push(frame)
      if (frames.length > limit) frames.splice(0, frames.length - limit)
    },
    snapshot() {
      return frames.map((frame) => ({ ...frame }))
    },
  }
}
