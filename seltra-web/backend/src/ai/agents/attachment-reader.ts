// What the merchant attached (a screenshot of a design, a zip of assets, a brief as a document) is part of the request.
// This turns each file into plain text the planner can use, so the questions and the build follow the material
// instead of only the few words typed next to it.
import { inflateRawSync } from 'node:zlib'

export interface RawAttachment { name: string; type: string; data: string }

export interface AttachmentUnderstanding {
  /** One paragraph per file: what it is and what it shows or says. */
  brief: string
  /** Files that were received but could not be read; the merchant is asked about these instead of guessing. */
  unreadable: string[]
  /** True when an attached image looks like a page or screen design to reproduce. */
  hasDesign: boolean
}

const MAX_FILES = 6
const MAX_IMAGE_BYTES = 4 * 1024 * 1024
const MAX_TEXT_CHARS = 6000
const TEXT_TYPES = /^(text\/|application\/(json|xml|javascript|x-yaml))/i
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|html?|css|js|jsx|ts|tsx|svg|xml|ya?ml|rtf)$/i

function decode(data: string): { mime: string; bytes: Buffer } | null {
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,(.*)$/s.exec(data)
  if (!match) return null
  return { mime: match[1].toLowerCase(), bytes: Buffer.from(match[2], 'base64') }
}

/** A small zip reader (central directory + deflate). Enough for .zip bundles and Office files; never extracts to disk. */
export function readZipEntries(buffer: Buffer, limit = 400): Array<{ name: string; read: () => Buffer | null }> {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) return []
  const count = Math.min(buffer.readUInt16LE(end + 10), limit)
  let offset = buffer.readUInt32LE(end + 16)
  const entries: Array<{ name: string; read: () => Buffer | null }> = []
  for (let index = 0; index < count && offset + 46 <= buffer.length; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break
    const method = buffer.readUInt16LE(offset + 10)
    const size = buffer.readUInt32LE(offset + 20)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const local = buffer.readUInt32LE(offset + 42)
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')
    offset += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/') || name.includes('..') || name.startsWith('__MACOSX')) continue
    entries.push({
      name,
      read: () => {
        try {
          if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) return null
          const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
          const raw = buffer.subarray(start, start + size)
          if (method === 0) return raw
          // Bounded output: a zip bomb cannot grow past a few MB.
          return method === 8 ? inflateRawSync(raw, { maxOutputLength: 4 * 1024 * 1024 }) : null
        } catch {
          return null
        }
      },
    })
  }
  return entries
}

const clean = (value: string) => value.replace(/\s+/g, ' ').trim()

function officeText(name: string, entries: ReturnType<typeof readZipEntries>): string {
  const want = /\.docx$/i.test(name) ? /^word\/document\.xml$/ : /\.pptx$/i.test(name) ? /^ppt\/slides\/slide\d+\.xml$/ : /\.xlsx$/i.test(name) ? /^xl\/sharedStrings\.xml$/ : null
  if (!want) return ''
  const parts: string[] = []
  for (const entry of entries.filter((item) => want.test(item.name)).slice(0, 30)) {
    const xml = entry.read()?.toString('utf8') ?? ''
    parts.push(clean(xml.replace(/<\/(w:p|a:p|si)>/g, '\n').replace(/<[^>]+>/g, ' ')))
  }
  return parts.join('\n').slice(0, MAX_TEXT_CHARS)
}

async function describeImage(file: { name: string; mime: string; bytes: Buffer }): Promise<string | null> {
  const account = process.env.CF_ACCOUNT_ID ?? process.env.CLOUDFLARE_ACCOUNT_ID ?? process.env.MODEL_ACCOUNT_ID
  const token = process.env.CF_AI_API_TOKEN ?? process.env.CLOUDFLARE_API_TOKEN ?? process.env.MODEL_API_KEY
  if (!account || !token) return null
  const model = process.env.AI_MODEL_VISION || '@cf/meta/llama-4-scout-17b-16e-instruct'
  const system = 'You read a merchant\'s attached image so a website or app can be built from it. Describe ONLY what is visible, in plain text under 1800 characters: what it is (a website page, an app screen, a logo, a product photo, a floor plan, a document), the brand or business name if shown, every visible section from top to bottom with its heading and key wording, the navigation items, the calls to action, the colours (name them and give hex guesses), the typography style, the layout and mood, and any products, prices or contact details shown. Do not invent anything that is not visible. Start with "TYPE:" followed by one of page, screen, logo, photo, document, other.'
  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: 900,
        temperature: 0.1,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: [{ type: 'text', text: `File name: ${file.name}` }, { type: 'image_url', image_url: { url: `data:${file.mime};base64,${file.bytes.toString('base64')}` } }] },
        ],
      }),
      signal: AbortSignal.timeout(40_000),
    })
    if (!response.ok) return null
    const json = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const text = json.choices?.[0]?.message?.content
    return typeof text === 'string' && text.trim().length > 20 ? text.trim().slice(0, 2200) : null
  } catch {
    return null
  }
}

/** Reads what it can from every attachment. Never throws: an unreadable file is reported, not fatal. */
export async function understandAttachments(attachments: unknown): Promise<AttachmentUnderstanding | null> {
  if (!Array.isArray(attachments) || !attachments.length) return null
  const lines: string[] = []
  const unreadable: string[] = []
  let hasDesign = false
  const files = attachments.filter((item): item is RawAttachment => Boolean(item) && typeof (item as RawAttachment).name === 'string' && typeof (item as RawAttachment).data === 'string').slice(0, MAX_FILES)
  for (const item of files) {
    const name = item.name.replace(/[\r\n]+/g, ' ').slice(0, 120)
    const decoded = decode(item.data)
    if (!decoded) { unreadable.push(name); continue }
    const { mime, bytes } = decoded
    if (/^image\/(png|jpe?g|webp|gif)$/.test(mime)) {
      const description = bytes.length <= MAX_IMAGE_BYTES ? await describeImage({ name, mime, bytes }) : null
      if (!description) { unreadable.push(name); continue }
      if (/^TYPE:\s*(page|screen)/i.test(description)) hasDesign = true
      lines.push(`Image "${name}":\n${description}`)
    } else if (mime === 'application/zip' || /\.(zip|docx|pptx|xlsx)$/i.test(name)) {
      const entries = readZipEntries(bytes)
      if (!entries.length) { unreadable.push(name); continue }
      const office = officeText(name, entries)
      if (office) { lines.push(`Document "${name}":\n${office}`); continue }
      const listing = entries.slice(0, 60).map((entry) => entry.name).join(', ')
      const texts: string[] = []
      for (const entry of entries.filter((candidate) => TEXT_EXT.test(candidate.name)).slice(0, 6)) {
        const text = entry.read()?.toString('utf8')
        if (text) texts.push(`--- ${entry.name}\n${clean(text).slice(0, 1200)}`)
      }
      const images = entries.filter((candidate) => /\.(png|jpe?g|webp)$/i.test(candidate.name)).length
      lines.push(`Archive "${name}" holds ${entries.length} files (${images} images). Files: ${listing}${texts.length ? `\n${texts.join('\n')}` : ''}`.slice(0, 5000))
    } else if (TEXT_TYPES.test(mime) || TEXT_EXT.test(name)) {
      lines.push(`File "${name}":\n${bytes.toString('utf8').replace(/\u0000/g, '').slice(0, MAX_TEXT_CHARS)}`)
    } else {
      unreadable.push(name)
    }
  }
  if (!lines.length && !unreadable.length) return null
  return { brief: lines.join('\n\n').slice(0, 9000), unreadable, hasDesign }
}
