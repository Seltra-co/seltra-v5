export type PersistResult = { error: string | null; status?: number; aborted?: boolean }

/** About a minute of retrying in total: enough to ride out a Backend restart or deploy. */
export const DEFAULT_PERSIST_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000]

/**
 * A failure is worth retrying when the request never got an answer (network error, Backend
 * restarting) or the server said "try again" (5xx, 408, 429). Other 4xx answers (bad evidence
 * 409, forbidden, not found, unauthorized) will not change by repeating the same request.
 * Run events carry a unique `eventKey` and the Backend returns the existing row for a repeat,
 * so retrying is safe.
 */
export function isRetryablePersistFailure(result: PersistResult): boolean {
  if (!result.error || result.aborted) return false
  const status = result.status
  if (status === undefined) return true
  return status >= 500 || status === 408 || status === 429
}

export async function persistWithRetry(
  attempt: () => Promise<PersistResult>,
  options: {
    delaysMs?: readonly number[]
    sleep?: (ms: number) => Promise<void>
    onRetry?: (info: { attempt: number; delayMs: number; error: string | null; status?: number }) => void
  } = {},
): Promise<PersistResult & { attempts: number }> {
  const delays = options.delaysMs ?? DEFAULT_PERSIST_RETRY_DELAYS_MS
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  let attempts = 0
  for (;;) {
    attempts += 1
    const result = await attempt()
    if (!isRetryablePersistFailure(result) || attempts > delays.length) return { ...result, attempts }
    const delayMs = delays[attempts - 1]
    options.onRetry?.({ attempt: attempts, delayMs, error: result.error, status: result.status })
    await sleep(delayMs)
  }
}
