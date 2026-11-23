const SILENT_EXACT = new Set([
  'telemetry:event',
  'window:query-invalidations',
  'distributed-machine:snapshot',
  'distributed-machine:operation-outcome',
])

export const isCoreFailureFrame = (channel, payload) => {
  if (channel === 'distributed-machine:operation-outcome' && payload?.ok === false) return true
  if (typeof channel === 'string' && /(?:^|[.:])failed$/.test(channel)) return true
  const name = typeof payload?.eventName === 'string' ? payload.eventName : ''
  return /(?:_failed|:error|_retry)$/.test(name)
}

export const isSilentCoreChannel = (channel, payload) => {
  if (isCoreFailureFrame(channel, payload)) return false
  if (SILENT_EXACT.has(channel)) return true
  return typeof channel === 'string' && channel.startsWith('chat:stream:')
}
