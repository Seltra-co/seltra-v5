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
