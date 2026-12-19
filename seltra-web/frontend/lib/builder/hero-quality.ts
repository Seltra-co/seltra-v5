/**
 * What goes on a project card. The picture used to be taken once, from whatever the preview showed first, and never again,
 * so an app whose first preview was the empty starter page ("Welcome to Your New App") kept that picture after it was built.
 * A picture is now refreshed when a build finishes (and when it is older than the app), and one that is just a blank or
 * near-empty page is never kept.
 */

/** Share of pixels that are the page's main colour, or within `tolerance` of it, in an RGBA pixel array. */
export function dominantShare(rgba: ArrayLike<number>, tolerance = 28): number {
  const pixels = Math.floor(rgba.length / 4)
  if (!pixels) return 1
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>()
  for (let i = 0; i < pixels; i++) {
    const key = ((rgba[i * 4] >> 4) << 8) | ((rgba[i * 4 + 1] >> 4) << 4) | (rgba[i * 4 + 2] >> 4)
    const bucket = buckets.get(key)
    if (bucket) { bucket.r += rgba[i * 4]; bucket.g += rgba[i * 4 + 1]; bucket.b += rgba[i * 4 + 2]; bucket.n++ }
    else buckets.set(key, { r: rgba[i * 4], g: rgba[i * 4 + 1], b: rgba[i * 4 + 2], n: 1 })
  }
  let top = { r: 0, g: 0, b: 0, n: 0 }
  for (const bucket of buckets.values()) if (bucket.n > top.n) top = bucket
  const [mr, mg, mb] = [top.r / top.n, top.g / top.n, top.b / top.n]
  let near = 0
  for (let i = 0; i < pixels; i++) {
    if (Math.abs(rgba[i * 4] - mr) <= tolerance && Math.abs(rgba[i * 4 + 1] - mg) <= tolerance && Math.abs(rgba[i * 4 + 2] - mb) <= tolerance) near++
  }
  return near / pixels
}

/** A page with one flat colour and a few small words (an empty starter, a blank or crashed app) is not a cover. */
export const BLANK_SHARE = 0.975
export const isBlankShare = (share: number) => share >= BLANK_SHARE

/** Decodes a captured picture at a small size and says whether it is blank. A picture that cannot be read counts as usable. */
export async function isBlankCapture(dataUrl: string): Promise<boolean> {
  try {
    const image = new Image()
    image.src = dataUrl
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 96
    canvas.height = 60
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return false
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return isBlankShare(dominantShare(context.getImageData(0, 0, canvas.width, canvas.height).data))
  } catch {
    return false
  }
}

const STALE_AFTER_MS = 5 * 60_000

/** Whether the card picture should be taken (again) now. */
export function heroCaptureNeeded(input: { hasSnapshot: boolean; snapshotUpdatedAt?: string | null; appUpdatedAt?: string | null; appVersion?: number; builtThisSession: boolean }): boolean {
  if (!input.hasSnapshot) return true
  // A build finished while this page was open: the app is not what the old picture shows.
  if (input.builtThisSession) return true
  const shot = Date.parse(input.snapshotUpdatedAt ?? '')
  const app = Date.parse(input.appUpdatedAt ?? '')
  // A picture older than the app's last change (a build or a failed attempt touched it since) is taken again.
  return (input.appVersion ?? 0) > 0 && Number.isFinite(shot) && Number.isFinite(app) && app - shot > STALE_AFTER_MS
}
