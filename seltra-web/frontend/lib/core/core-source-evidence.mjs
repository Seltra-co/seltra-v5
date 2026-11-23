const SOURCE_FILE = /\.(?:tsx?|jsx?|vue|svelte|html|css)$/i
const SOURCE_SUCCESS = /^local_agent:(?:search_replace|write|edit)(?:_file)?[:_]success$/

export function isSourceTelemetryEvent(payload) {
  if (!payload || typeof payload !== 'object') return false
  const eventName = typeof payload.eventName === 'string' ? payload.eventName : ''
  const filePath = payload.properties?.filePath
  return SOURCE_SUCCESS.test(eventName) && typeof filePath === 'string' && SOURCE_FILE.test(filePath)
}
