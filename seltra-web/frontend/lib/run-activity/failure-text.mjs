export function failureText(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return ''
  for (const key of ['message', 'error', 'reason', 'user_message']) {
    const value = payload[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}
