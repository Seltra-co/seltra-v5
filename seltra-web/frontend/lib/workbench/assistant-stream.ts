import { isVisibleCoreFailureLine } from './assistant-stream-errors.mjs'

const INTERNAL_STREAM_CHATTER = /\b(?:playwright|node_modules|no terminal|tool (?:errors?|failures?|failed)|tool call failed)\b/i
const MODEL_PREVIEW_CLAIM = /\bpreview\s+ready\b/i
const INTERNAL_CORE_CONTROL_MESSAGE = /^(?:a model-backed planning turn has already completed without runtime tools|continue from the completed plan in this conversation|the app blueprint has been approved\. please build the app based on the following approved blueprint)\b/i
// The dashboard puts a planning instruction ahead of the merchant's first prompt; it is not the merchant's words.
const INTERNAL_CORE_USER_PREFIX = /^(?:This app still needs its initial blueprint\.|The merchant has already answered the planning questions \(|Continue the existing project from its current files and conversation\.)[\s\S]*?\n\s*\n/i
const INTERNAL_CORE_CONTEXT_SUFFIX = /\s*(?:Building a first version based on:|The merchant answered these planning questions:)[\s\S]*$/i
const PROMPT_CONTRACT = /for every new build request|first visible assistant output|streamed build narration|do not call update_todos|do not .*before the user approves|first call write_app_blueprint|do not create todos, edit files|before approval|prompt[- ]contract|system prompt/i

/** Keep implementation traces out of customer-facing assistant text. Core phase events own preview status. */
// Tool and reasoning markup (a whole file body can sit inside one tag). Lines inside it must never be filtered:
// dropping a line from the middle of a tag corrupts the tag and loses everything after it on reload.
const PROTECTED_MARKUP = /<think\b[^>]*>[\s\S]*?(?:<\/think>|$)|<((?:dyad|seltra)-[a-z-]+)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi

function filterVisibleLines(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => isVisibleCoreFailureLine(line) || !INTERNAL_STREAM_CHATTER.test(line) && !MODEL_PREVIEW_CLAIM.test(line) && !PROMPT_CONTRACT.test(line))
    .join('\n')
}

export function projectAssistantStreamText(content: string): string {
  if (INTERNAL_CORE_CONTROL_MESSAGE.test(content.trim())) return ''
  let out = ''
  let cursor = 0
  for (const match of content.matchAll(PROTECTED_MARKUP)) {
    const start = match.index ?? 0
    out += filterVisibleLines(content.slice(cursor, start)) + match[0]
    cursor = start + match[0].length
  }
  out += filterVisibleLines(content.slice(cursor))
  return out.replace(/\n{3,}/g, '\n\n').trim()
}

export function projectCoreConversationMessage(role: 'user' | 'assistant', content: string): string {
  const trimmed = content.trim()
  if (INTERNAL_CORE_CONTROL_MESSAGE.test(trimmed)) return ''

  const visibleContent = trimmed.replace(INTERNAL_CORE_USER_PREFIX, '').replace(INTERNAL_CORE_CONTEXT_SUFFIX, '').trim()
  return role === 'assistant' ? projectAssistantStreamText(visibleContent) : visibleContent
}

export function projectAssistantOpeningText(content: string): string {
  const firstLine = projectAssistantStreamText(content).split(/\r?\n/, 1)[0]?.split(/<(?:(?:dyad|seltra)-|think\b)/i, 1)[0]?.trim() ?? ''
  if (!firstLine || firstLine.length > 240 || /[{}\[\]<>]/.test(firstLine) || PROMPT_CONTRACT.test(firstLine)) return ''
  return firstLine.match(/^(.{1,240}?[.!?])(?:\s|$)/)?.[1]?.trim() ?? ''
}
