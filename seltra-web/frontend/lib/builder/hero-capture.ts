/**
 * The picture on a project card is the store's hero as a desktop visitor sees it. The merchant's own preview is as
 * wide as their screen (390 px on a phone), so the capture loads a second, unseen copy at a fixed desktop size.
 */
export const HERO_CAPTURE_WIDTH = 960
export const HERO_CAPTURE_HEIGHT = 600
/** Time for the app, its fonts and its hero picture to settle after the document loads. */
const SETTLE_MS = 4_000
const TIMEOUT_MS = 45_000

/** Loads the preview off to the side and asks it for a picture of itself. Returns a cancel function. */
export function captureHeroAtDesktopWidth(previewUrl: string, onCapture: (dataUrl: string) => void): () => void {
  const origin = new URL(previewUrl).origin
  const requestId = crypto.randomUUID()
  const frame = document.createElement('iframe')
  frame.tabIndex = -1
  frame.title = 'Store cover capture'
  frame.setAttribute('aria-hidden', 'true')
  frame.setAttribute('sandbox', 'allow-same-origin allow-scripts')
  // Kept inside the viewport and only made invisible: a cross-origin frame moved off screen is not painted,
  // and the screenshot inside it would never finish.
  frame.style.cssText = `position:fixed;left:0;top:0;width:${HERO_CAPTURE_WIDTH}px;height:${HERO_CAPTURE_HEIGHT}px;opacity:0.001;z-index:-1;pointer-events:none;border:0`

  let settle: number | undefined
  const stop = () => {
    window.clearTimeout(settle)
    window.clearTimeout(deadline)
    window.removeEventListener('message', onMessage)
    frame.remove()
  }
  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return
    const data = event.data as { type?: string; requestId?: string; success?: boolean; dataUrl?: string }
    if (data?.type !== 'dyad-screenshot-response' || data.requestId !== requestId) return
    stop()
    if (data.success && typeof data.dataUrl === 'string' && data.dataUrl.startsWith('data:image/')) onCapture(data.dataUrl)
  }
  const deadline = window.setTimeout(stop, TIMEOUT_MS)
  window.addEventListener('message', onMessage)
  frame.addEventListener('load', () => {
    window.clearTimeout(settle)
    settle = window.setTimeout(() => frame.contentWindow?.postMessage({ type: 'dyad-take-screenshot', requestId }, origin), SETTLE_MS)
  })
  frame.src = previewUrl
  document.body.appendChild(frame)
  return stop
}
