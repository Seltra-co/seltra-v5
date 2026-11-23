const MAX_BYTES = 30_000
const encoder = new TextEncoder()
const byteLength = (value) => encoder.encode(JSON.stringify(value)).byteLength

function truncateUtf8(value, maxBytes, omittedLabel = 'bytes') {
  const bytes = encoder.encode(value)
  if (bytes.byteLength <= maxBytes) return value
  const markerFor = (omitted) => `…[truncated ${omitted} ${omittedLabel}]`
  let keep = Math.max(0, maxBytes - encoder.encode(markerFor(bytes.byteLength)).byteLength)
  let prefix = new TextDecoder().decode(bytes.slice(0, keep))
  while (encoder.encode(prefix).byteLength + encoder.encode(markerFor(bytes.byteLength - encoder.encode(prefix).byteLength)).byteLength > maxBytes && keep > 0) {
    keep = Math.max(0, keep - 8)
    prefix = new TextDecoder().decode(bytes.slice(0, keep))
  }
  return `${prefix}${markerFor(bytes.byteLength - encoder.encode(prefix).byteLength)}`
}

export function clampUtf8Text(value, maxBytes) {
  return truncateUtf8(String(value), maxBytes)
}

function normalize(value, depth = 0) {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object') return value
  if (depth > 8) return '[nested payload omitted]'
  if (Array.isArray(value)) return value.map((entry) => normalize(entry, depth + 1))
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalize(entry, depth + 1)]))
}

function shrinkLargestStrings(value, targetBytes) {
  const strings = []
  const visit = (node, parent, key, path = []) => {
    if (typeof node === 'string') strings.push({ parent, key, value: node, path })
    else if (node && typeof node === 'object') for (const [childKey, child] of Object.entries(node)) visit(child, node, childKey, [...path, childKey])
  }
  visit(value, null, '')
  strings.sort((a, b) => encoder.encode(b.value).byteLength - encoder.encode(a.value).byteLength)
  for (const entry of strings) {
    if (byteLength(value) <= targetBytes) break
    const currentBytes = encoder.encode(entry.value).byteLength
    const excess = byteLength(value) - targetBytes
    const limit = Math.max(0, currentBytes - excess - 64)
    entry.parent[entry.key] = truncateUtf8(entry.value, limit)
  }
}

/** Bounds the complete serialized payload by UTF-8 bytes, including nested strings. */
export function clampRunPayload(payload, maxBytes = MAX_BYTES) {
  const out = normalize(payload && typeof payload === 'object' ? payload : { value: payload })
  if (Object.hasOwn(out, 'errorDetail')) {
    const raw = out.errorDetail && typeof out.errorDetail === 'object' ? out.errorDetail : {}
    const explicitMessage = typeof raw.message === 'string' ? raw.message : typeof out.errorMessage === 'string' ? out.errorMessage : typeof out.message === 'string' ? out.message : 'The run failed.'
    const explicitTail = typeof raw.tail === 'string' ? raw.tail : typeof out.stderrTail === 'string' ? out.stderrTail : typeof out.tail === 'string' ? out.tail : ''
    out.errorDetail = {
      code: typeof raw.code === 'string' ? raw.code.slice(0, 100) : typeof out.errorCode === 'string' ? out.errorCode.slice(0, 100) : 'RUN_FAILED',
      message: truncateUtf8(explicitMessage, 500),
      tail: truncateUtf8(explicitTail, 4_000),
      runId: typeof raw.runId === 'string' ? raw.runId : typeof out.runId === 'string' ? out.runId : null,
      coreTraceId: typeof raw.coreTraceId === 'string' ? raw.coreTraceId : typeof out.coreTraceId === 'string' ? out.coreTraceId : null,
    }
    delete out.transcript
    delete out.messages
  }
  if (Object.hasOwn(out, 'coreFrameDiagnostics')) {
    const diagnostics = out.coreFrameDiagnostics
    delete out.coreFrameDiagnostics
    if (out.type === 'run.failed' || out.type === 'run.worker.completed' || out.terminalFailure === true) {
      if (Array.isArray(diagnostics)) out.coreFrameDiagnostics = diagnostics.slice(-10)
    }
  }
  if (byteLength(out) <= maxBytes) return out
  shrinkLargestStrings(out, maxBytes - 128)
  if (byteLength(out) > maxBytes) {
    for (const key of ['coreFrameDiagnostics', 'transcript', 'messages', 'stack', 'details']) delete out[key]
    shrinkLargestStrings(out, maxBytes - 128)
  }
  if (byteLength(out) > maxBytes) {
    const fallback = { code: 'PAYLOAD_TRUNCATED', message: 'Event payload exceeded the 30000 byte limit.', truncated: true }
    shrinkLargestStrings(fallback, maxBytes - 128)
    return fallback
  }
  return out
}

export const runPayloadByteLength = byteLength
