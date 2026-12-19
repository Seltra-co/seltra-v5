// Presentation helpers for agent tool activity in the chat pane.
// Rendering only: these never change what the agent does.

const TOOL_LABELS = {
  read_file: 'Read file',
  read: 'Read file',
  write_file: 'Wrote file',
  write: 'Wrote file',
  search_replace: 'Edited file',
  edit_file: 'Edited file',
  edit: 'Edited file',
  rename_file: 'Renamed file',
  rename: 'Renamed file',
  delete_file: 'Deleted file',
  delete: 'Deleted file',
  copy_file: 'Copied file',
  list_files: 'Listed files',
  grep: 'Searched code',
  code_search: 'Searched code',
  web_search: 'Searched the web',
  web_fetch: 'Read a web page',
  add_dependency: 'Added a package',
  restart_app: 'Restarted the app',
  update_todos: 'Updated the plan',
  set_chat_summary: 'Named the chat',
  planning_questionnaire: 'Asked setup questions',
  write_app_blueprint: 'Wrote the app plan',
  generate_image: 'Generated an image',
  run_type_checks: 'Checked types',
  run_pre_commit: 'Ran checks',
  read_logs: 'Read app logs',
}

function humanize(name) {
  const words = String(name).replace(/^(?:dyad|seltra)[-_]/, '').split(/[-_\s]+/).filter(Boolean)
  if (!words.length) return 'Tool'
  const sentence = words.join(' ')
  return sentence[0].toUpperCase() + sentence.slice(1)
}

/** Human label for a tool name or a dyad-* tag ("dyad-search-replace" -> "Edited file"). */
export function toolLabel(name) {
  if (typeof name !== 'string' || !name.trim()) return 'Tool'
  const key = name.trim().toLowerCase().replace(/^(?:dyad|seltra)-/, '').replace(/-/g, '_')
  return TOOL_LABELS[key] ?? humanize(name)
}

export function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * Turns SEARCH/REPLACE edit markup into a readable line diff ("- old" / "+ new").
 * Content without that markup is returned decoded and trimmed.
 */
export function readableDiff(raw) {
  const text = decodeEntities(raw).replace(/\r\n/g, '\n')
  const blocks = [...text.matchAll(/<{3,}\s*SEARCH\s*\n([\s\S]*?)\n?={3,}\s*\n([\s\S]*?)\n?>{3,}\s*REPLACE/g)]
  if (!blocks.length) return text.trim()
  return blocks.map(([, before, after]) => [
    ...before.split('\n').filter((line, index, lines) => line || index < lines.length - 1).map((line) => `- ${line}`),
    ...after.split('\n').filter((line, index, lines) => line || index < lines.length - 1).map((line) => `+ ${line}`),
  ].join('\n')).join('\n…\n')
}

/**
 * One clear sentence for a failed tool/step. Error class names (DyadError,
 * TypeError, …) and stack frames stay out of the visible message.
 */
export function humanErrorMessage(payload) {
  const source = payload && typeof payload === 'object' ? payload : {}
  let text = ''
  for (const key of ['message', 'error', 'reason', 'user_message']) {
    const value = source[key]
    if (typeof value === 'string' && value.trim()) { text = value.trim(); break }
    if (value && typeof value === 'object' && typeof value.message === 'string') { text = value.message.trim(); break }
  }
  if (!text) return 'This step did not finish. Seltra will continue where it can.'
  text = text.split('\n')[0]
    .replace(/^(?:Error invoking remote method '[^']+':\s*)/i, '')
    .replace(/^(?:[A-Z][A-Za-z]*Error|DyadError)(?:\s*\[[^\]]*\])?\s*:\s*/, '')
    .trim()
  if (!text) return 'This step did not finish. Seltra will continue where it can.'
  return text.length > 220 ? `${text.slice(0, 217)}…` : text
}

const CONNECTION = /could not be reached|fetch failed|ECONN|ETIMEDOUT|EAI_AGAIN|socket hang up|network error|\b50[234]\b/i
const OUT_OF_CREDITS = /OUT_OF_CREDITS|insufficient credits|out of credits|credit.?limit|\b402\b/i
// The gateway's own safety limits (tokens or requests in a day, wall-clock per run). Reported as a 429 inside an AI_RetryError,
// so it has to be recognised before the "busy" rule below or a limit reads as a passing busy spell.
const USAGE_LIMIT = /budget exceeded|budget_exceeded|request limit reached|wall-clock limit/i
const BUSY = /rate.?limit|\b429\b|overloaded|capacity|AI_(?:RetryError|APICallError)/i
const INTERNAL = /(?:^|\s)(?:[A-Za-z_]*Error|DyadError)\s*(?:\[[^\]]*\])?:|\bAI_[A-Za-z]+|\bE[A-Z]{4,}\b|\bHTTP \d{3}\b|\n\s+at |^\s*[{[]/

const OUT_OF_CREDITS_MESSAGE = 'You’ve run out of credits, so the build stopped. Your work is saved. Add credits or upgrade your plan, then press Retry.'

// Internal stop reasons, in words a merchant can act on. Anything with a code not listed here and no friendly
// message falls through to the generic sentences below.
const CODE_MESSAGES = {
  COMPLETION_GATE_FAILED: 'Seltra couldn’t confirm everything works yet, so it paused before finishing. Your work is saved. Press Retry and Seltra will pick up where it left off.',
  INVALID_CREATE_APP_RESPONSE: 'Seltra couldn’t open your project just now. Your work is saved. Press Retry.',
  OUT_OF_CREDITS: OUT_OF_CREDITS_MESSAGE,
  CREDIT_LIMIT: OUT_OF_CREDITS_MESSAGE,
  CORE_NOT_READY: 'Your workspace is still starting. Press Retry in a moment.',
  RUNTIME_WAKING: 'Your workspace is still starting. Press Retry in a moment.',
  PROJECT_SERVICES_NOT_READY: 'Your store’s services are still being set up. Press Retry in a moment.',
}

/** A failed build in the merchant's words: never provider names, error classes or stack traces. */
export function plainFailureMessage(payload) {
  const source = payload && typeof payload === 'object' ? payload : { error: payload }
  const code = typeof source.code === 'string' ? source.code : ''
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code]
  const raw = ['message', 'error', 'reason', 'user_message']
    .map((key) => (typeof source[key] === 'string' ? source[key] : source[key]?.message))
    .find((value) => typeof value === 'string' && value.trim())?.trim() ?? ''
  if (!raw) return 'Something went wrong on our side. Press Retry.'
  if (OUT_OF_CREDITS.test(raw)) return OUT_OF_CREDITS_MESSAGE
  if (USAGE_LIMIT.test(raw)) return 'Seltra reached its usage limit for your workspace, so the build stopped. Your work is saved. Press Retry. If it stops again, the limit resets at midnight UTC, or contact support and we will lift it.'
  if (CONNECTION.test(raw)) return 'Seltra lost its connection for a moment, so the build stopped. Press Retry.'
  if (BUSY.test(raw)) return 'Our AI service is busy right now. Wait a minute, then press Retry.'
  if (INTERNAL.test(raw)) return 'Something went wrong on our side. Press Retry.'
  return humanErrorMessage(source)
}

const RUN_BOUNDARIES = new Set([
  'blueprint.ready',
  'run.waiting_for_user',
  'run.worker.completed',
  'run.completed',
  'run.failed',
  'run.cancelled',
  'run.stopped',
  'run.interrupted',
])

/**
 * A tool call that has a start but no recorded finish is only "running" while
 * the run is active and no later run boundary (plan ready, waiting for the
 * user, turn end) has been recorded. Otherwise it is settled.
 */
export function isToolCallRunning(call, records, active) {
  if (!call || !call.started || !active) return false
  const seq = Number(call.event?.seq)
  if (!Number.isFinite(seq)) return true
  return !records.some((record) => Number(record.seq) > seq && RUN_BOUNDARIES.has(record.type))
}
