const DEFAULT_TIMEOUT_MS = 90_000
const DEFAULT_MAX_ATTEMPTS = 20
const INITIAL_DELAY_MS = 500
const MAX_DELAY_MS = 8_000

export async function waitForPreview({
  probe,
  isCurrent,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  initialDelayMs = INITIAL_DELAY_MS,
  maxDelayMs = MAX_DELAY_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
}) {
  const startedAt = now()
  let attempts = 0
  let consecutiveServerErrors = 0

  while (attempts < maxAttempts && now() - startedAt < timeoutMs) {
    if (!isCurrent()) return { kind: 'cancelled', attempts }
    attempts += 1
    try {
      const remaining = timeoutMs - (now() - startedAt)
      let timeout
      const result = await Promise.race([
        probe(),
        new Promise((resolve) => {
          timeout = setTimeout(() => resolve(null), remaining)
        }),
      ]).finally(() => clearTimeout(timeout))
      if (!result) break
      if (result.ready) return { kind: 'ready', result, attempts }
      consecutiveServerErrors = result.status >= 500 ? consecutiveServerErrors + 1 : 0
      if (consecutiveServerErrors >= 3) {
        return {
          kind: 'failed',
          reason: `The app preview returned HTTP ${result.status}.`,
          attempts,
        }
      }
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error
        ? error.status
        : undefined
      if (status === 404) {
        return {
          kind: 'failed',
          reason: 'The Core preview probe route is unavailable (HTTP 404).',
          attempts,
        }
      }
      if (typeof status === 'number' && status >= 400 && status < 500) {
        return {
          kind: 'failed',
          reason: `The Core preview probe returned HTTP ${status}.`,
          attempts,
        }
      }
      consecutiveServerErrors = typeof status === 'number' && status >= 500
        ? consecutiveServerErrors + 1
        : 0
      if (consecutiveServerErrors >= 3) {
        return {
          kind: 'failed',
          reason: `The Core preview probe returned HTTP ${status}.`,
          attempts,
        }
      }
    }

    const remaining = timeoutMs - (now() - startedAt)
    if (remaining <= 0) break
    const delay = Math.min(maxDelayMs, initialDelayMs * 2 ** (attempts - 1), remaining)
    await sleep(delay)
  }

  if (!isCurrent()) return { kind: 'cancelled', attempts }
  return {
    kind: 'failed',
    reason: attempts >= maxAttempts
      ? `Preview did not become ready after ${attempts} checks.`
      : `Preview did not become ready within ${Math.ceil(timeoutMs / 1000)} seconds.`,
    attempts,
  }
}
