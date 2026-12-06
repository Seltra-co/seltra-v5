/**
 * One-click Figma sign-in for design import. The popup must be opened synchronously in the click handler
 * (browsers block pop-ups opened after an await), so callers open it first and hand it over here.
 *
 * The popup reports back with postMessage, but Figma's sign-in page can cut the link between the windows,
 * so the connection status is also polled until it turns connected.
 */
export type FigmaStatus = { available: boolean; connected: boolean; handle: string | null }

type Fetcher = <T>(path: string, opts?: RequestInit) => Promise<{ data: T | null; error: string | null }>

export const FIGMA_STATUS_PATH = '/api/v5/integrations/figma'

export function openFigmaPopup(): Window | null {
  try {
    return window.open('', 'seltra-figma', 'popup,width=520,height=720')
  } catch {
    return null
  }
}

export async function connectFigma(
  popup: Window | null,
  fetcher: Fetcher,
  options: { timeoutMs?: number; pollMs?: number; signal?: AbortSignal } = {},
): Promise<'connected' | 'cancelled' | 'blocked' | 'unavailable'> {
  if (!popup) return 'blocked'
  const link = await fetcher<{ url: string }>(`${FIGMA_STATUS_PATH}/connect`, { method: 'POST' })
  if (!link.data?.url) {
    popup.close()
    return 'unavailable'
  }
  popup.location.href = link.data.url

  return new Promise((resolve) => {
    let done = false
    const finish = (result: 'connected' | 'cancelled') => {
      if (done) return
      done = true
      window.removeEventListener('message', onMessage)
      window.clearInterval(poll)
      window.clearTimeout(timeout)
      options.signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; ok?: unknown } | null
      if (data?.type !== 'seltra:figma') return
      // Never trust the message alone: confirm with the backend before importing.
      if (data.ok === true) void check()
      else finish('cancelled')
    }
    const check = async () => {
      const status = await fetcher<FigmaStatus>(FIGMA_STATUS_PATH)
      if (status.data?.connected) finish('connected')
    }
    const onAbort = () => {
      try { popup.close() } catch { /* already closed */ }
      finish('cancelled')
    }
    window.addEventListener('message', onMessage)
    options.signal?.addEventListener('abort', onAbort)
    const poll = window.setInterval(() => void check(), options.pollMs ?? 2_000)
    const timeout = window.setTimeout(() => finish('cancelled'), options.timeoutMs ?? 180_000)
  })
}
