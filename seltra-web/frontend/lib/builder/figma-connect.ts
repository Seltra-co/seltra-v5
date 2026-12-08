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

/** An imported Figma design waiting in the composer: shown as a card, sent as hidden design context. */
export type FigmaImportItem = { fileName: string; sourceUrl: string; previewUrl?: string; context: string; file?: File }

/** What the builder is asked to do when the merchant sends a Figma design without typing anything. */
export const FIGMA_DEFAULT_REQUEST = 'Rebuild this Figma design as a working site, as close to the design as possible: the same sections in the same order, the same layout, colours, fonts, spacing and wording.'

export const FIGMA_CONTEXT_MARKER = 'Figma design reference imported by Seltra.'

/** The Figma file's name, read back from the design data attached to a prompt. */
export function figmaDesignName(content: string): string {
  const at = content.indexOf(FIGMA_CONTEXT_MARKER)
  if (at < 0) return ''
  const found = /"fileName"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(content.slice(at))
  if (!found) return ''
  try {
    return String(JSON.parse(found[1])).trim().slice(0, 60)
  } catch {
    return ''
  }
}

/** True when the merchant sent a design without typing, so the only words are Seltra's own instruction. */
export function isFigmaOnlyPrompt(content: string): boolean {
  const typed = content.split(FIGMA_CONTEXT_MARKER)[0].trim()
  return typed === FIGMA_DEFAULT_REQUEST || (!typed && content.includes(FIGMA_CONTEXT_MARKER))
}

/**
 * What the merchant sees for a prompt: their own words, never the design data or the builder instruction.
 * A design sent without any words reads as one short line naming it.
 */
export function stripFigmaContext(content: string): string {
  if (isFigmaOnlyPrompt(content)) {
    const name = figmaDesignName(content)
    return name ? `Build my “${name}” design from Figma` : 'Build my design from Figma'
  }
  const at = content.indexOf(FIGMA_CONTEXT_MARKER)
  return at < 0 ? content : content.slice(0, at).trimEnd()
}

/** Puts the hidden design data after the merchant's words (or a default request when they typed none). */
export function withFigmaContext(text: string, item: FigmaImportItem | null): string {
  if (!item) return text
  return `${text.trim() || FIGMA_DEFAULT_REQUEST}\n\n${item.context}`
}

/** The render Core downloaded, as a file the builder receives like any attached image. */
export function previewFile(image: { name?: string; mimeType?: string; base64?: string } | undefined): File | undefined {
  if (!image?.base64 || !image.mimeType || !/^image\/(png|jpeg)$/.test(image.mimeType)) return undefined
  try {
    const binary = atob(image.base64)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return new File([bytes], image.name || 'figma-design.png', { type: image.mimeType })
  } catch {
    return undefined
  }
}
