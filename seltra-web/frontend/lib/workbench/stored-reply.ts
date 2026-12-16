/**
 * The copy of an assistant reply that is saved with the conversation.
 *
 * A build reply carries far more than the merchant ever sees: the model's reasoning and whole file bodies inside
 * tool tags, often over 100 KB. Saving its first 28,000 bytes kept that bulk and threw away the end, so a reopened
 * project showed one progress line and no summary. Strip the bulk instead; if it is still too long, drop the
 * middle and keep the closing message.
 */
import { closeOrphanThinks } from './think-tags.ts'

const BLOCK = /<think\b[^>]*>[\s\S]*?(?:<\/think>|$)|<((?:dyad|seltra)-([a-z-]+))\b([^>]*)>([\s\S]*?)(?:<\/\1>|$)/gi
/** Tags whose body is what the merchant reads or what the thread needs to redraw itself. */
const KEEP_BODY = new Set(['image-generation', 'questionnaire', 'app-blueprint', 'write-plan', 'exit-plan'])
const encoder = new TextEncoder()
const bytes = (value: string) => encoder.encode(value).byteLength

function strip(content: string, toolBodyLimit: number): string {
  return content.replace(BLOCK, (match: string, tag?: string, kind?: string, attributes?: string, body?: string) => {
    if (!tag) return '<think></think>'
    if (KEEP_BODY.has((kind ?? '').toLowerCase())) return match
    return `<${tag}${attributes}>${(body ?? '').slice(0, toolBodyLimit)}</${tag}>`
  })
}

/** Whole lines from the start of `text` (or its end), within `limit` bytes. */
function lines(text: string, limit: number, fromEnd: boolean): string {
  const all = text.split('\n')
  if (fromEnd) all.reverse()
  const kept: string[] = []
  let size = 0
  for (const line of all) {
    size += bytes(line) + 1
    if (size > limit) break
    kept.push(line)
  }
  return (fromEnd ? kept.reverse() : kept).join('\n')
}

/** What of a reply is prose, the same for the full copy and the saved one. */
export function proseOf(content: string): string {
  return closeOrphanThinks(content).replace(BLOCK, ' ').replace(/\s+/g, ' ').trim()
}

export function storedReply(content: string, maxBytes = 28_000): string {
  const source = closeOrphanThinks(content)
  let out = source
  for (const limit of [400, 0]) {
    out = strip(source, limit)
    if (bytes(out) <= maxBytes) return out
  }
  // The end matters most: it holds the closing summary.
  const tail = lines(out, Math.floor(maxBytes * 0.6), true)
  const head = lines(out, maxBytes - bytes(tail) - 2, false)
  return `${head}\n\n${tail}`
}

/**
 * The part of a streamed reply that is not already in the thread. A turn that paused for the merchant's answers carries
 * on in the same stream, so what was said before the pause stays where it is and only the rest is new.
 */
export function unshownReply(content: string, shownOffset: number, shownPrefix: string): string {
  const continues = shownOffset > 0 && content.length >= shownOffset && content.startsWith(shownPrefix)
  return continues ? content.slice(shownOffset) : content
}
