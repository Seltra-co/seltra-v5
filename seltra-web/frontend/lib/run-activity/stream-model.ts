import { classifyToolBlock, toPastTense } from './merchant-view.ts'

/**
 * Turns the parsed blocks of one assistant message into what the merchant sees, following the Lovable parity spec
 * (seltra-v5-agent-activity-ui.md):
 *
 *  - L1 (chat): muted past-tense phase lines, one short narration sentence between phases, a bare image grid,
 *    the plan card, and the final message.
 *  - L2/L3 (Details): the rows folded inside each phase line (a plain summary per tool call, raw body on expand).
 *  - The live status line (above the composer) is a separate, single present-tense string.
 *
 * Nothing here invents progress: every line comes from a block that exists in the message.
 */

export type RawBlock =
  | { kind: 'text'; content: string }
  | { kind: 'thought'; complete: boolean }
  | { kind: 'status'; title: string; state: string; content: string }
  | { kind: 'output'; title: string; state: string; content: string }
  | { kind: 'blueprint'; blueprint: Record<string, unknown> }
  | { kind: 'asset'; prompt: string; path: string; state: string }
  | { kind: 'error'; title: string; content: string }
  | { kind: 'tool'; label: string; target?: string; detail: string; state: string }

export type StreamRow = { id: string; title: string; raw: string; state: 'running' | 'done' | 'failed'; count: number }
export type StreamAsset = Extract<RawBlock, { kind: 'asset' }>
export type StreamItem =
  | { kind: 'phase'; key: string; label: string; rows: StreamRow[]; thoughts: number }
  | { kind: 'narration'; key: string; text: string }
  | { kind: 'images'; key: string; assets: StreamAsset[] }
  | { kind: 'blueprint'; key: string; block: Extract<RawBlock, { kind: 'blueprint' }> }
  | { kind: 'error'; key: string; title: string; content: string }
  | { kind: 'final'; key: string; text: string }

export type StreamPlan = {
  items: StreamItem[]
  /** The one present-tense line for the status pinned above the composer; null when nothing is running. */
  live: string | null
  /** True when the message changed the app (it wrote or edited at least one file). */
  changedApp: boolean
  /** Label of the first phase, used as the version title for follow-up edits. */
  firstPhase: string | null
}

const FAILED = /error|failed|aborted/i
const FINISHED = /finished|complete/i

/**
 * Words about how the store is built, which a merchant should never see in a progress line ("Now the shell and
 * design tokens."). The model is told this too, but it does not always listen, so the line is dropped here.
 */
const BUILDER_JARGON = /\b(shell|design system|design tokens?|tokens|components?|scaffold\w*|starter|codebase|project structure|boilerplate|router|routing|routes?|hooks?|state management|props|schema|api|endpoints?|typescript|tsx?|jsx|react|tailwind|shadcn|vite|npm|dependenc(?:y|ies)|imports?|refactor\w*|type ?checks?|lint\w*|build passed|data layer|context provider|app\.tsx|src\/|\.tsx?\b|files?|folders?)\b/i

/** True when a progress sentence talks about the build's internals rather than the merchant's store. */
export function isBuilderJargon(sentence: string): boolean {
  return BUILDER_JARGON.test(sentence)
}

/** One short plain sentence for the chat: first paragraph, no markdown furniture, cut at a sentence end. */
export function shortNarration(text: string, max = 240): string {
  const paragraph = text
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .split(/\n\s*\n/)
    .map((part) => part.replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '').replace(/\s+/g, ' ').trim())
    .find(Boolean) ?? ''
  if (paragraph.length <= max) return paragraph
  const head = paragraph.slice(0, max)
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '))
  return end > 60 ? head.slice(0, end + 1) : `${head.slice(0, max - 1).trimEnd()}…`
}

function rowOf(block: Extract<RawBlock, { kind: 'tool' }>, running: boolean): { row: StreamRow; category: string | null } {
  const category = classifyToolBlock(block.label, block.target)
  const failed = FAILED.test(block.state)
  const done = FINISHED.test(block.state)
  const state: StreamRow['state'] = failed ? 'failed' : done || !running ? 'done' : 'running'
  const title = category ? toPastTense(category) : block.label.trim() || 'Worked on the project'
  const raw = [block.target, block.detail].filter(Boolean).join('\n\n')
  return { row: { id: `${block.label}:${block.target ?? ''}`, title, raw, state, count: 1 }, category }
}

/** Consecutive rows that say the same thing become one row with a count and the joined raw bodies. */
function mergeRows(rows: StreamRow[]): StreamRow[] {
  const merged: StreamRow[] = []
  for (const row of rows) {
    const last = merged.at(-1)
    if (last && last.title === row.title && last.state === row.state) {
      last.count += 1
      last.raw = [last.raw, row.raw].filter(Boolean).join('\n\n— — —\n\n')
    } else merged.push({ ...row })
  }
  return merged
}

const MEANINGFUL_LAST = (category: string) => !/^Understanding/.test(category)

/** A build from an imported design says so: it is reading and matching a design, not studying an existing project. */
const DESIGN_WORDING: Record<string, string> = {
  'Looking at your store so far': 'Reading your design',
  'Looked at your store so far': 'Read your design',
  'Choosing your colours and fonts': 'Matching your colours and fonts',
  'Chose your colours and fonts': 'Matched your colours and fonts',
  'Building your menu and footer': 'Building your header and footer',
  'Built your menu and footer': 'Built your header and footer',
  'Building the parts of your store': 'Building the sections of your design',
  'Built the parts of your store': 'Built the sections of your design',
  'Laying out your pages': 'Laying out your page',
  'Laid out your pages': 'Laid out your page',
  'Polishing your store': 'Matching the details of your design',
  'Polished your store': 'Matched the details of your design',
  'Checking your store': 'Comparing it with your design',
  'Checked your store': 'Compared it with your design',
}
const designWording = (label: string) => DESIGN_WORDING[label] ?? label

/** The finished line under an image grid says what really happened, never "Created" when images failed. */
export function imagesLabel(assets: StreamAsset[]): string {
  const failed = assets.filter((asset) => FAILED.test(asset.state)).length
  if (!failed) return 'Created your visual assets'
  if (failed === assets.length) return failed === 1 ? "Couldn't create your image" : "Couldn't create your images"
  return `Created ${assets.length - failed} of ${assets.length} images`
}

/**
 * The status line while a build's images sit in their own message above the reply. The reply is still empty then,
 * so reading it alone said "Thinking…" while pictures were visibly arriving, and nothing when they had arrived.
 */
export function imageStepStatus(images: StreamAsset[], replyStarted: boolean): string | null {
  if (!images.length) return null
  const done = images.filter((asset) => FINISHED.test(asset.state) || FAILED.test(asset.state)).length
  if (done < images.length) return `Creating your images (${done} of ${images.length} ready)`
  return replyStarted ? null : 'Images done. Now writing your store…'
}

export function planStream(blocks: RawBlock[], options: { running: boolean; awaiting?: boolean; fromDesign?: boolean }): StreamPlan {
  const { running, awaiting = false } = options
  const items: StreamItem[] = []
  let rows: StreamRow[] = []
  let categories: string[] = []
  let thoughts = 0
  let imageGroup = null as StreamAsset[] | null
  let imageOnlyPhase = false
  let phaseImages: StreamAsset[] = []
  let changedApp = false
  let live: string | null = null
  let lastTextIndex = -1
  blocks.forEach((block, index) => { if (block.kind === 'text' && block.content.trim()) lastTextIndex = index })
  const hasFinal = !running && !awaiting && lastTextIndex >= 0

  const flushImages = () => {
    if (imageGroup?.length) { items.push({ kind: 'images', key: `images-${imageGroup[0]?.path ?? items.length}`, assets: imageGroup }); imageOnlyPhase = true; phaseImages.push(...imageGroup) }
    imageGroup = null
  }
  const flushPhase = () => {
    flushImages()
    const meaningful = categories.filter(MEANINGFUL_LAST)
    const category = meaningful.at(-1) ?? categories.at(-1) ?? null
    // A group of tool calls becomes a line only once it has finished (something follows it, or the run ended).
    const label = category ? toPastTense(category) : imageOnlyPhase ? imagesLabel(phaseImages) : null
    if (label) items.push({ kind: 'phase', key: `phase-${items.length}`, label, rows: mergeRows(rows), thoughts })
    rows = []; categories = []; thoughts = 0; imageOnlyPhase = false; phaseImages = []
  }

  blocks.forEach((block, index) => {
    if (block.kind === 'text') {
      const text = block.content.trim()
      if (!text) return
      flushPhase()
      if (hasFinal && index === lastTextIndex) {
        // A round that stopped right after a one-line progress note ("Now the shell and design tokens.") ends on
        // that note; it is still a progress line, not a summary, so jargon keeps it out of the chat.
        if (!(text.length < 160 && !text.includes('\n') && isBuilderJargon(text))) items.push({ kind: 'final', key: 'final', text })
      }
      else {
        const sentence = shortNarration(text)
        // One narration per phase: a second sentence with no work in between adds nothing.
        if (sentence && !isBuilderJargon(sentence) && items.at(-1)?.kind !== 'narration') items.push({ kind: 'narration', key: `narration-${items.length}`, text: sentence })
      }
      return
    }
    if (block.kind === 'asset') {
      imageGroup = [...(imageGroup ?? []), block]
      return
    }
    if (block.kind === 'tool') {
      if (imageGroup) flushImages()
      const { row, category } = rowOf(block, running)
      if (category) categories.push(category)
      if (category || row.state === 'failed') rows.push(row)
      if (/^(wrote file|edited file|copied file|renamed file|deleted file)/i.test(block.label)) changedApp = true
      return
    }
    if (block.kind === 'thought') { thoughts += 1; return }
    if (block.kind === 'blueprint') { flushPhase(); items.push({ kind: 'blueprint', key: `blueprint-${items.length}`, block }); return }
    if (block.kind === 'error') { flushPhase(); items.push({ kind: 'error', key: `error-${items.length}`, title: block.title, content: block.content }); return }
    if ((block.kind === 'status' || block.kind === 'output') && FAILED.test(block.state)) {
      flushPhase()
      items.push({ kind: 'error', key: `error-${items.length}`, title: block.title, content: block.content })
    }
    // Other status and output blocks are protocol, never chat.
  })

  // What is still open at the end of the message.
  const tail = blocks.at(-1)
  if (running) {
    if (tail?.kind === 'asset' || (imageGroup && imageGroup.length)) live = tail?.kind === 'asset' && !FINISHED.test(tail.state) && tail.state !== 'finished' ? 'Generating image' : live
    if (!live && tail?.kind === 'tool') {
      const category = classifyToolBlock(tail.label, tail.target)
      live = category ?? 'Working on it'
    }
    if (!live && categories.length) live = categories.at(-1) ?? null
    if (!live) live = 'Thinking…'
    // The open group (and any pending images) belong to the status line until they finish.
    if (imageGroup?.length) flushImages()
  } else {
    flushPhase()
  }

  if (options.fromDesign) {
    for (const item of items) {
      if (item.kind !== 'phase') continue
      item.label = designWording(item.label)
      item.rows = item.rows.map((row) => ({ ...row, title: designWording(row.title) }))
    }
    if (live) live = live === 'Thinking…' ? (changedApp ? 'Matching your design…' : 'Reading your design…') : designWording(live)
  }

  const phases = items.filter((item): item is Extract<StreamItem, { kind: 'phase' }> => item.kind === 'phase')
  return { items, live, changedApp, firstPhase: phases[0]?.label ?? null }
}

/** Title for the version card: the app name for the first build, the first phase for a follow-up edit. */
export function versionTitle(options: { appName?: string; firstBuild: boolean; firstPhase: string | null }): string {
  if (options.firstBuild) return options.appName ? `Built ${options.appName}` : 'Built your store'
  return options.firstPhase ?? 'Updated your store'
}

export type Chip = { label: string; kind: 'publish' | 'prompt'; prompt?: string }

/**
 * The suggestion chips under a finished message. Publishing is always first; the rest follow what the closing
 * message actually says is still open, so a chip never offers something that is already done.
 */
export function suggestionChips(finalText: string, options: { failed?: boolean } = {}): Chip[] {
  // After a build that failed or was cut off there is nothing to publish or restyle: the notice offers Retry.
  if (options.failed) return []
  const text = finalText.toLowerCase()
  const chips: Chip[] = [{ label: 'Publish your store', kind: 'publish' }]
  if (/payment|paystack|mobile money|checkout/.test(text) && /(not|n't|isn't|aren't|yet|skipped|connect)/.test(text)) {
    chips.push({ label: 'Connect payments', kind: 'prompt', prompt: 'Connect real card and Mobile Money payments to checkout.' })
  }
  if (/made up|assum|placeholder|sample|invented|i chose/.test(text)) {
    chips.push({ label: 'Set real prices', kind: 'prompt', prompt: 'I will give you the real prices, delivery fees and contact details. Ask me for each one, then update the store.' })
  }
  if (/newsletter|email list|subscribers/.test(text)) {
    chips.push({ label: 'Save newsletter signups', kind: 'prompt', prompt: 'Save newsletter subscribers so I can see and export them.' })
  }
  chips.push({ label: 'Change the look', kind: 'prompt', prompt: 'Show me three alternative colour and font directions for this brand and apply the one I choose.' })
  return chips.slice(0, 4)
}
