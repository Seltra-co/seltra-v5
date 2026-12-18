'use client'

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Circle, ClipboardList, Loader2, RotateCcw, Sparkles, TriangleAlert, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CoreTodo, CoreTodoRunOutcome } from '@/lib/builder/core-todos'
import { decodeEntities, readableDiff, toolLabel } from '@/lib/run-activity/tool-presentation.mjs'
import { classifyToolBlock, toPastTense } from '@/lib/run-activity/merchant-view'
import { closeOrphanThinks } from '@/lib/workbench/think-tags'
import { questionnaireDraftKey } from '@/lib/workbench/questionnaire-draft'

export type { CoreTodo } from '@/lib/builder/core-todos'
export type CoreQuestion = { id: string; type: 'text' | 'radio' | 'checkbox'; question: string; why?: string; shapes?: 'brand' | 'palette' | 'pages' | 'content' | 'imagery' | 'features' | 'integrations'; options?: string[]; required?: boolean; placeholder?: string; showWhen?: { id: string; equals: string } }
export type CoreQuestionnaire = { requestId: string; chatId: number; questions: CoreQuestion[]; isResponding?: boolean; generationError?: boolean }
export type CoreBlueprint = { chatId: number; appName: string; userPrompt: string; templateId: string; themeId: string; designDirection: string; primaryColor: string; visuals?: Array<{ type: string; description: string; prompt: string }> }

export type MessageBlock =
  | { kind: 'text'; content: string }
  | { kind: 'thought'; complete: boolean }
  | { kind: 'status'; title: string; state: string; content: string }
  | { kind: 'output'; title: string; state: string; content: string }
  | { kind: 'blueprint'; blueprint: Omit<CoreBlueprint, 'chatId'> }
  | { kind: 'asset'; prompt: string; path: string; state: string }
  | { kind: 'error'; title: string; content: string }
  | { kind: 'tool'; label: string; target?: string; detail: string; state: string }

function decodeAttribute(value: string) {
  return value.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
}

function attributes(source: string) {
  const result: Record<string, string> = {}
  for (const match of source.matchAll(/([\w-]+)="([^"]*)"/g)) result[match[1]] = decodeAttribute(match[2])
  return result
}

export function parseMessage(rawSource: string): MessageBlock[] {
  const source = closeOrphanThinks(rawSource)
  const blocks: MessageBlock[] = []
  const token = /<(think)\s*>([\s\S]*?)(?:<\/think>|$)|<((?:dyad|seltra)-[a-z-]+)\b([^>]*)>([\s\S]*?)(?:<\/\3>|$)/gi
  const pushText = (content: string) => {
    // Legacy Core tool tags are protocol markup, not conversation copy. A
    // truncated/partial stream can leave an unmatched closing tag outside the
    // parser token; remove that orphan so it never leaks into the transcript.
    const visible = content.replace(/<\/(?:dyad|seltra)-[a-z-]+\s*>/gi, '')
    const toolFailure = visible.trim().match(/^Tool ['"][^'"]+['"] failed:[\s\S]*/i)
    if (toolFailure) blocks.push({ kind: 'error', title: 'One step did not finish', content: toolFailure[0] })
    else if (visible) blocks.push({ kind: 'text', content: visible })
  }
  let cursor = 0
  for (const match of source.matchAll(token)) {
    const start = match.index ?? 0
    if (start > cursor) pushText(source.slice(cursor, start))
    if (match[1]) {
      blocks.push({ kind: 'thought', complete: match[0].toLowerCase().endsWith('</think>') })
    } else {
      const sourceTag = (match[3] ?? '').toLowerCase()
      const tag = sourceTag.replace(/^seltra-/, 'dyad-')
      const attrs = attributes(match[4] ?? '')
      const actionTitles: Record<string, string> = {
        'dyad-write': attrs.path ? `Writing ${attrs.path}` : 'Writing files',
        'dyad-edit': attrs.path ? `Updating ${attrs.path}` : 'Updating files',
        'dyad-rename': attrs.path ? `Renaming ${attrs.path}` : 'Renaming a file',
        'dyad-delete': 'Removing a file', 'dyad-git': 'Saving changes', 'dyad-write-plan': 'Build plan',
        'dyad-exit-plan': 'Plan updated', 'dyad-app-blueprint': 'App blueprint', 'dyad-questionnaire': 'Follow-up questions',
        'dyad-image-generation': 'Preparing an image', 'dyad-command': 'Next step',
      }
      const isOutput = tag === 'dyad-output'
      const knownTags = new Set([
        ...Object.keys(actionTitles),
        'dyad-output',
        'dyad-app-blueprint',
        'dyad-image-generation',
        'dyad-questionnaire',
      ])
      const complete = match[0].toLowerCase().endsWith(`</${sourceTag}>`)
      if (!knownTags.has(tag) || ['dyad-write', 'dyad-edit', 'dyad-rename', 'dyad-delete'].includes(tag)) {
        // Agent tool markup is shown as a compact tool row with a readable,
        // collapsed detail — never as raw protocol text.
        const body = match[5] ?? ''
        const isFileWrite = tag === 'dyad-write'
        blocks.push({
          kind: 'tool',
          label: tag === 'dyad-write' ? 'Wrote file' : tag === 'dyad-edit' ? 'Edited file' : toolLabel(tag),
          ...(attrs.path || attrs.file || attrs.query ? { target: attrs.path || attrs.file || attrs.query } : {}),
          detail: isFileWrite ? '' : readableDiff(body).slice(0, 4000),
          state: attrs.state || (attrs.type === 'error' ? 'error' : complete ? 'finished' : 'pending'),
        })
        cursor = start + match[0].length
        continue
      }
      if (tag === 'dyad-app-blueprint') {
        blocks.push({ kind: 'blueprint', blueprint: { appName: attrs['app-name'] || '', userPrompt: '', templateId: attrs.template || '', themeId: attrs.theme || '', designDirection: attrs['design-direction'] || '', primaryColor: attrs['primary-color'] || '' } })
        cursor = start + match[0].length
        continue
      }
      if (tag === 'dyad-image-generation') {
        blocks.push({ kind: 'asset', prompt: attrs.prompt || 'Generated visual', path: attrs.path || '', state: attrs.state || (match[0].toLowerCase().endsWith(`</${sourceTag}>`) ? 'finished' : 'pending') })
        cursor = start + match[0].length
        continue
      }
      if (tag === 'dyad-questionnaire') {
        const answers = [...(match[5] ?? '').matchAll(/<qa\s+question="([^"]*)"\s+type="([^"]*)">([\s\S]*?)<\/qa>/gi)]
        blocks.push({ kind: 'status', title: 'Your answers will guide the build', state: attrs.state || 'finished', content: answers.map((answer) => `${decodeAttribute(answer[1])}\n${answer[3].trim()}`).join('\n\n') || 'Your answers have been saved.' })
        cursor = start + match[0].length
        continue
      }
      blocks.push({
        kind: isOutput ? 'output' : 'status',
        title: attrs.title || attrs.message || (isOutput ? 'Notice' : actionTitles[tag] || 'Seltra activity'),
        state: attrs.state || (attrs.type === 'error' ? 'error' : complete ? 'finished' : 'pending'),
        content: decodeEntities(match[5] ?? ''),
      })
    }
    cursor = start + match[0].length
  }
  if (cursor < source.length) pushText(source.slice(cursor))

  // A partial custom tag at the end of a live stream is parser state, not user-facing copy.
  const last = blocks.at(-1)
  if (last?.kind === 'text') {
    const partialTag = last.content.lastIndexOf('<')
    if (partialTag >= 0 && /^<\/?[a-z][\w-]*(?:\s[^>]*)?$/i.test(last.content.slice(partialTag))) {
      last.content = last.content.slice(0, partialTag)
    }
  }
  // Some models narrate their reasoning as lone bold titles ("**Planning the layout**") between tool calls.
  // Hide those titles everywhere except the final text block, so the closing summary keeps its headings.
  const lastTextIndex = blocks.map((block) => block.kind).lastIndexOf('text')
  blocks.forEach((block, index) => {
    if (block.kind !== 'text' || index === lastTextIndex) return
    block.content = block.content.replace(/(^|\n)[ \t]*\*\*[^*\n]{3,90}\*\*[ \t]*(?=\n|$)/g, '$1')
  })
  const visibleBlocks = blocks.filter((block) =>
    block.kind !== 'text' || block.content.trim(),
  ).filter((block) =>
    !(block.kind === 'status' &&
      ((block.title === 'Working' && !/error|failed|aborted/i.test(block.state)) ||
        block.title === 'Seltra activity' && !block.content?.trim())),
  )
  return visibleBlocks.filter((block, index) => {
    const previous = visibleBlocks[index - 1]
    if (block.kind !== 'status' || previous?.kind !== 'status') return true
    if (block.title === 'Working' && previous.title === 'Working') return false
    return !(block.title === previous.title && block.state === previous.state && block.content.trim() === previous.content.trim())
  })
}

type QuestionnaireProps = { questionnaire: CoreQuestionnaire; onSubmit: (answers: Record<string, string> | null) => void; onRetry?: () => void }

export function CoreQuestionnaireCard(props: QuestionnaireProps) {
  // A new set of questions starts clean: its own saved draft, and nothing carried over on screen.
  const storageKey = questionnaireDraftKey(props.questionnaire.requestId, props.questionnaire.questions)
  return <QuestionnaireDraft key={storageKey} storageKey={storageKey} {...props} />
}

function QuestionnaireDraft({ questionnaire, onSubmit, onRetry, storageKey }: QuestionnaireProps & { storageKey: string }) {
  const { questions: allQuestions } = questionnaire
  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [draftLoaded, setDraftLoaded] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as { index?: number; answers?: Record<string, string> } | null
      if (saved) {
        setIndex(Math.min(saved.index ?? 0, Math.max(allQuestions.length - 1, 0)))
        setAnswers(saved.answers ?? {})
      }
    } catch { /* Ignore an invalid local draft and keep the current questionnaire usable. */ }
    setDraftLoaded(true)
  }, [storageKey, allQuestions.length])
  useEffect(() => {
    if (!draftLoaded || questionnaire.isResponding) return
    localStorage.setItem(storageKey, JSON.stringify({ index, answers }))
  }, [storageKey, index, answers, questionnaire.isResponding, draftLoaded])
  if (!allQuestions.length && questionnaire.generationError) {
    return <section className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4" role="alert">
      <p className="text-sm text-white/80">Seltra could not generate project-specific questions. Retry, or skip questions and continue with the original prompt.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={questionnaire.isResponding || !onRetry} onClick={onRetry} className="rounded-lg bg-white/10 px-3 py-2 text-sm text-white disabled:opacity-50">{questionnaire.isResponding ? 'Retrying…' : 'Retry'}</button>
        <button type="button" disabled={questionnaire.isResponding} onClick={() => onSubmit(null)} className="rounded-lg px-3 py-2 text-sm text-white/65 hover:bg-white/10 disabled:opacity-50">Skip questions</button>
      </div>
    </section>
  }
  // Single-choice questions arrive with the first option preselected as "Seltra's pick"; the merchant can
  // change it or write their own. Multi-select and free-text questions are never preselected.
  const recommended = (item: CoreQuestion) => (item.type === 'checkbox' || item.type === 'text' ? undefined : item.options?.find((option) => option !== 'Other'))
  const merged: Record<string, string> = { ...Object.fromEntries(allQuestions.flatMap((item) => { const pick = recommended(item); return pick ? [[item.id, pick]] : [] })), ...answers }
  // A follow-up that only matters for one answer ("type your own name") is skipped for every other answer.
  const questions = allQuestions.filter((item) => !item.showWhen || merged[item.showWhen.id] === item.showWhen.equals)
  const question = questions[Math.min(index, Math.max(questions.length - 1, 0))]
  if (!question) return null
  const recommendedOption = recommended(question)
  const answer = merged[question.id] ?? ''
  const isLast = index === questions.length - 1
  const hasOther = question.options?.includes('Other') ?? false
  const otherSelected = question.type === 'checkbox' ? answer.split('\n').includes('Other') : answer === 'Other' || answer.startsWith('Other: ')

  const updateAnswer = (value: string) => setAnswers((current) => ({ ...current, [question.id]: value }))
  const submit = (value: Record<string, string> | null) => {
    localStorage.removeItem(storageKey)
    setDraftLoaded(false)
    onSubmit(value)
  }
  const advance = () => {
    if (question.required !== false && !answer.trim()) return
    if (isLast) submit(merged)
    else setIndex((current) => Math.min(current + 1, questions.length - 1))
  }

  return (
    <section className="my-3 w-full min-w-0 max-w-[390px] overflow-hidden rounded-2xl border border-white/[0.1] bg-[#202220] shadow-[0_16px_50px_rgba(0,0,0,.18)]" aria-label="Build questionnaire">
      <header className={cn('flex items-start justify-between gap-3 px-4 py-3', !collapsed && 'border-b border-white/[0.07]')}>
        <div className="min-w-0">
          <h3 className="text-sm font-medium leading-5 text-white">{question.question}</h3>
          {question.why && <p className="mt-0.5 text-xs leading-4 text-white/50">{question.why}</p>}
          {collapsed && questions.length > 1 && <p className="mt-0.5 text-xs text-white/40">Question {index + 1} of {questions.length}</p>}
        </div>
        <button type="button" onClick={() => setCollapsed((value) => !value)} aria-expanded={!collapsed} aria-label={collapsed ? 'Expand questions' : 'Collapse questions'} className="shrink-0 rounded-md p-1 text-white/45 hover:text-white"><ChevronDown className={cn('h-4 w-4 transition-transform', !collapsed && 'rotate-180')} /></button>
      </header>
      {!collapsed && <div className="px-3.5 py-3">
        <div className="mt-3 space-y-2">
          {question.type === 'text' || !question.options?.length ? (
            <textarea value={answer} onChange={(event) => updateAnswer(event.target.value)} placeholder={question.placeholder || 'Type your answer…'} rows={2} className="w-full resize-y rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/35 focus:border-emerald-400/50" />
          ) : question.type === 'checkbox' ? (
            <div className="space-y-2">{question.options.map((option) => { const selected = answer.split('\n').includes(option); return <button type="button" key={option} onClick={() => updateAnswer(selected ? answer.split('\n').filter((item) => item !== option && !(option === 'Other' && item.startsWith('Other detail: '))).join('\n') : [...answer.split('\n').filter(Boolean), option].join('\n'))} className={cn('flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors', selected ? 'border-emerald-400/35 bg-emerald-400/[0.08] text-white' : 'border-white/[0.08] bg-white/[0.02] text-white/75 hover:bg-white/[0.06]')}><span className={cn('grid h-4 w-4 shrink-0 place-items-center rounded border', selected ? 'border-emerald-400 bg-emerald-400 text-[#0c1710]' : 'border-white/25')}>{selected && <Check className="h-3 w-3" />}</span>{option}</button>})}</div>
          ) : (
            <div className="space-y-2">{question.options.map((option) => { const selected = option === 'Other' ? otherSelected : answer === option; return <button type="button" key={option} onClick={() => updateAnswer(option === 'Other' ? (otherSelected ? '' : 'Other: ') : option)} className={cn('flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors', selected ? 'border-emerald-400/35 bg-emerald-400/[0.08] text-white' : 'border-white/[0.08] bg-white/[0.02] text-white/75 hover:bg-white/[0.06]')}><span className={cn('grid h-4 w-4 shrink-0 place-items-center rounded-full border', selected ? 'border-emerald-400' : 'border-white/25')}>{selected && <span className="h-2 w-2 rounded-full bg-emerald-400" />}</span><span className="min-w-0">{option}</span>{option === recommendedOption && <span className="ml-auto shrink-0 rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">Seltra’s pick</span>}</button>})}</div>
          )}
          {hasOther && otherSelected && <textarea autoFocus value={question.type === 'checkbox' ? answer.split('\n').find((item) => item.startsWith('Other detail: '))?.slice(14) ?? '' : answer.replace(/^Other:\s*/, '')} onChange={(event) => question.type === 'checkbox' ? updateAnswer([...answer.split('\n').filter((item) => item !== 'Other' && !item.startsWith('Other detail: ')), 'Other', ...(event.target.value ? [`Other detail: ${event.target.value}`] : [])].join('\n')) : updateAnswer(`Other: ${event.target.value}`)} placeholder="Tell us a little more" rows={2} className="w-full resize-y rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/35 focus:border-emerald-400/50" />}
        </div>
        <footer className="mt-3 flex items-center justify-between">
          <div className="flex items-center gap-1"><button type="button" aria-label="Previous question" onClick={() => setIndex((current) => Math.max(0, current - 1))} disabled={index === 0 || questionnaire.isResponding} className="rounded-lg p-1.5 text-white/45 hover:text-white disabled:opacity-25"><ChevronLeft className="h-4 w-4" /></button><button type="button" aria-label="Next question" onClick={() => setIndex((current) => Math.min(questions.length - 1, current + 1))} disabled={isLast || questionnaire.isResponding} className="rounded-lg p-1.5 text-white/45 hover:text-white disabled:opacity-25"><ChevronRight className="h-4 w-4" /></button></div>
          <div className="flex items-center gap-3"><button type="button" onClick={() => submit(null)} disabled={questionnaire.isResponding} className="rounded-lg px-2 py-2 text-xs text-white/70 hover:text-white disabled:opacity-25">Skip</button><button type="button" onClick={advance} disabled={(question.required !== false && !answer.trim()) || questionnaire.isResponding} className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500 px-4 py-2 text-xs font-semibold text-[#082012] hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45">{questionnaire.isResponding ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{isLast ? 'Submit' : 'Next'}</button></div>
        </footer>
      </div>}
    </section>
  )
}

export function CoreTodoProgress({ todos, outcome = 'running', onRetry }: { todos: CoreTodo[]; outcome?: CoreTodoRunOutcome; onRetry?: () => void }) {
  const [open, setOpen] = useState(true)
  if (!todos.length) return null
  const done = todos.filter((todo) => todo.status === 'completed').length
  const active = todos.find((todo) => todo.status === 'in_progress')
  const terminal = outcome !== 'running'
  const title = outcome === 'ready'
    ? 'Ready to preview'
    : outcome === 'degraded'
      ? 'Ready with items to fix'
      : outcome === 'failed'
        ? 'Build failed'
        : active?.content || (done === todos.length ? 'All steps complete' : 'Build progress')
  return <section className="my-3 w-full min-w-0 max-w-[680px] overflow-hidden rounded-xl border border-white/[0.08] bg-[#171b19]">
    <button type="button" onClick={() => setOpen((value) => !value)} className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-white/[0.025]">
      <span className="flex min-w-0 items-center gap-2.5"><span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-lg', outcome === 'failed' ? 'bg-rose-400/10 text-rose-300' : 'bg-emerald-400/10 text-emerald-300')}>{terminal ? outcome === 'failed' ? <TriangleAlert className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" /> : <ClipboardList className="h-4 w-4" />}</span><span className="truncate text-sm font-medium text-white">{title}</span></span>
      <span className="flex shrink-0 items-center gap-2 text-xs text-white/50">{done}/{todos.length}<ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} /></span>
    </button>
    {open && <ol className="space-y-2 border-t border-white/[0.06] px-4 py-3">{todos.map((todo) => <li key={todo.id} className={cn('flex min-w-0 items-start gap-2.5 text-[13px]', todo.status === 'completed' ? 'text-white/40' : 'text-white/75')}>
      {todo.status === 'completed' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> : todo.status === 'in_progress' && !terminal ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-emerald-300" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-white/25" />}
      <span className={cn('min-w-0 break-words [overflow-wrap:anywhere]', todo.status === 'completed' && 'line-through')}>{todo.content}</span>
    </li>)}</ol>}
    {terminal && <div className={cn('flex items-center justify-between gap-3 border-t border-white/[0.06] px-4 py-3 text-xs', outcome === 'failed' ? 'text-rose-200/80' : 'text-white/55')}>
      <span>{outcome === 'ready' ? 'Build completed successfully.' : outcome === 'degraded' ? 'Build completed with items that may need attention.' : 'The build stopped before completion.'}</span>
      {outcome === 'failed' && onRetry && <button type="button" onClick={onRetry} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-400 px-2.5 py-1.5 font-semibold text-[#082012]"><RotateCcw className="h-3.5 w-3.5" />Retry</button>}
    </div>}
  </section>
}

/** Inline markdown (bold, italics, code) without a dependency; unknown syntax stays as plain text. */
function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|(?<![*\w])\*[^*\s][^*]*\*(?!\w))/g)
  return parts.map((part, index) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={index} className="font-semibold">{part.slice(2, -2)}</strong>
    if (/^`[^`]+`$/.test(part)) return <code key={index} className="rounded bg-white/10 px-1 py-0.5 font-mono text-[0.85em]">{part.slice(1, -1)}</code>
    if (/^\*[^*]+\*$/.test(part)) return <em key={index}>{part.slice(1, -1)}</em>
    return part
  })
}

export function MarkdownText({ text, className }: { text: string; className?: string }) {
  const lines = text.replace(/\n{3,}/g, '\n\n').trim().split('\n')
  const out: ReactNode[] = []
  let list: string[] = []
  let table: string[][] = []
  const flushTable = () => {
    if (!table.length) return
    const [head, ...body] = table
    out.push(<div key={`t-${out.length}`} className="my-2 overflow-x-auto"><table className="w-full border-collapse text-left text-[13px]"><thead><tr>{head.map((cell, i) => <th key={i} className="border-b border-white/15 px-2 py-1.5 font-semibold">{renderInline(cell)}</th>)}</tr></thead><tbody>{body.map((row, r) => <tr key={r}>{head.map((_, i) => <td key={i} className="border-b border-white/[0.06] px-2 py-1.5">{renderInline(row[i] ?? '')}</td>)}</tr>)}</tbody></table></div>)
    table = []
  }
  const flush = () => { flushTable(); if (list.length) { const items = list; out.push(<ul key={`ul-${out.length}`} className="my-1.5 list-disc space-y-1 pl-5">{items.map((item, i) => <li key={i}>{renderInline(item)}</li>)}</ul>); list = [] } }
  lines.forEach((raw) => {
    const line = raw.trimEnd()
    // GitHub-style table rows: | a | b |. The | --- | separator row is dropped.
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (list.length) flush()
      const cells = line.trim().slice(1, -1).split('|').map((cell) => cell.trim())
      if (!cells.every((cell) => /^:?-{2,}:?$/.test(cell))) table.push(cells)
      return
    }
    flushTable()
    const bullet = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/)
    if (bullet) { list.push(bullet[1]); return }
    flush()
    if (!line.trim()) return
    const heading = line.match(/^#{1,6}\s+(.*)$/)
    out.push(<p key={`p-${out.length}`} className={cn('my-1.5', heading && 'font-semibold')}>{renderInline(heading ? heading[1] : line)}</p>)
  })
  flush()
  return <div className={cn('min-w-0 break-words [overflow-wrap:anywhere]', className)}>{out}</div>
}

/** Lovable-style: a short narrative stays in the thread; a long report folds into "More details". */
function NarrativeText({ text, merchant, final = false }: { text: string; merchant: boolean; final?: boolean }) {
  const clean = text.replace(/\n{3,}/g, '\n\n').trim()
  if (!merchant) return <MarkdownText text={clean} className="my-2" />
  // The closing message is the one the merchant must read (what is live, what is still open), so it is never folded away.
  if (final) return <MarkdownText text={clean} className="my-3 text-[15px] leading-[1.65] text-white" />
  const paragraphs = clean.split(/\n\s*\n/)
  const isReport = clean.length > 420 || /^\s*(?:[-*•]|\d+[.)])\s/m.test(clean)
  if (!isReport) return <MarkdownText text={clean} className="my-3 text-[16px] font-medium leading-[1.6] text-white" />
  const lead = paragraphs[0].split('\n').filter((line) => !/^\s*(?:[-*•]|\d+[.)])\s/.test(line)).join(' ').trim()
  const short = lead.length > 260 ? `${lead.slice(0, 257).trimEnd()}…` : lead
  return <div className="my-2 min-w-0">
    {short && <MarkdownText text={short} className="text-[16px] font-medium leading-[1.6] text-white" />}
    <details className="mt-1 min-w-0"><summary className="w-fit cursor-pointer list-none text-[13px] text-white/45 hover:text-white/75">More details</summary><MarkdownText text={clean} className="mt-1.5 text-[13px] leading-6 text-white/65" /></details>
  </div>
}

export function BlueprintCard({ blueprint, onApprove, onNameChange, approvalError, approved = false, onOpenPreview }: { blueprint: CoreBlueprint; onApprove?: () => Promise<void>; onNameChange: (name: string) => void; approvalError?: string; approved?: boolean; onOpenPreview?: () => void }) {
  const [name, setName] = useState(blueprint.appName)
  const [approving, setApproving] = useState(false)
  const [expanded, setExpanded] = useState(!approved)
  useEffect(() => { if (approved) setExpanded(false) }, [approved])
  return <section className="my-3 w-full min-w-0 max-w-[420px] overflow-hidden rounded-2xl border border-emerald-400/25 bg-[#202220] shadow-[0_16px_50px_rgba(0,0,0,.18)]" aria-label="App plan">
    <div className="flex items-center justify-between gap-3 px-4 pt-3.5"><span className="min-w-0 truncate text-[15px] font-medium text-white">{name.trim() || blueprint.appName || 'Your app plan'}</span><button type="button" onClick={() => setExpanded((current) => !current)} aria-expanded={expanded} aria-label={expanded ? 'Collapse plan' : 'Expand plan'} className="shrink-0 rounded-md p-1 text-white/45 hover:text-white"><ChevronDown className={cn('h-4 w-4 transition-transform', expanded && 'rotate-180')} /></button></div>
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 pt-2"><span className="whitespace-nowrap px-1 text-xs text-white/40">{approved ? 'Approved plan' : 'Ready for review'}</span><span className="flex flex-wrap items-center gap-1.5"><button type="button" onClick={() => setExpanded((current) => !current)} className="whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] text-white/75 hover:bg-white/[0.06] hover:text-white">{expanded ? 'Hide Details' : 'View Details'}</button>{approved && onOpenPreview && <button type="button" onClick={onOpenPreview} className="rounded-full bg-emerald-500 px-4 py-1.5 text-[13px] font-semibold text-[#082012] hover:bg-emerald-400">Preview</button>}</span></div>
    {expanded && <div className="border-t border-white/[0.07] p-4">
    <label className="block text-xs text-white/50">App name<input value={name} onChange={(event) => { setName(event.target.value); onNameChange(event.target.value) }} className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-400/50" /></label>
    <p className="mt-3 text-sm leading-6 text-white/65">{blueprint.designDirection || 'Core will build the app from your prompt.'}</p>
    {blueprint.primaryColor && <div className="mt-3 flex items-center gap-2 text-xs text-white/55"><span className="h-4 w-4 rounded-full border border-white/20" style={{ backgroundColor: blueprint.primaryColor }} aria-hidden />Brand colour</div>}
    {approvalError && <p role="alert" className="mt-3 rounded-lg border border-rose-300/20 bg-rose-300/[0.06] px-3 py-2 text-sm text-rose-100">{approvalError}</p>}
    {approved ? <p className="mt-4 text-xs text-emerald-200/70">Seltra is continuing with this plan.</p> : <div className="mt-4 flex justify-end"><button type="button" disabled={approving || !name.trim() || !onApprove} onClick={async () => { if (!onApprove) return; setApproving(true); try { await onApprove() } catch { /* The dashboard reports the Core operation error. */ } finally { setApproving(false) } }} className="inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-[#082012] hover:bg-emerald-300 disabled:opacity-50">{approving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{approvalError ? 'Retry approval' : 'Continue'}</button></div>}
    </div>}
  </section>
}

const INITIAL_ACTIVITY = ['Thinking', 'Planning', 'Imagining', 'Exploring', 'Reasoning', 'Mulling']
const BUILD_ACTIVITY = ['Moulding', 'Crafting', 'Assembling', 'Forging', 'Sketching', 'Wiring', 'Polishing', 'Building', 'Rendering']

function CoreActivity({ hasResponse }: { hasResponse: boolean }) {
  const [index, setIndex] = useState(0)
  const words = hasResponse ? BUILD_ACTIVITY : INITIAL_ACTIVITY
  useEffect(() => {
    setIndex(0)
    const timer = window.setInterval(() => setIndex((current) => (current + 1) % words.length), 3600)
    return () => window.clearInterval(timer)
  }, [hasResponse, words.length])
  return <div className="my-3 inline-flex items-center gap-2.5 rounded-full border border-white/[0.07] bg-white/[0.025] px-3 py-1.5 text-[13px] text-white/50" aria-live="polite"><Sparkles className="h-3.5 w-3.5 text-emerald-300/80" /><span>{words[index]}…</span></div>
}

/** Short human caption for an asset: strips "Visual brief:" and art-direction tails from the raw image prompt. */
function assetCaption(prompt: string): string {
  const cleaned = prompt.replace(/^\s*(visual brief|logo|photo|image)\s*:\s*/i, '').split(/\s+(?:Palette anchor|Art direction)\s*:/i)[0].trim()
  const first = cleaned.split(/(?<=[.!?])\s|,\s/)[0] || cleaned
  return first.length > 70 ? `${first.slice(0, 67).trimEnd()}…` : first
}

function GeneratedAssets({ assets, loadAsset, onRetry }: { assets: Array<Extract<MessageBlock, { kind: 'asset' }>>; loadAsset?: (path: string) => Promise<string>; onRetry?: (prompt: string) => Promise<void> }) {
  const [images, setImages] = useState<Record<string, string>>({})
  const [failed, setFailed] = useState<string[]>([])
  const [retrying, setRetrying] = useState<string[]>([])
  const requested = useRef(new Set<string>())
  const [selected, setSelected] = useState<{ url: string; prompt: string } | null>(null)
  const assetKey = assets.map((asset) => `${asset.path}:${asset.prompt}`).join('|')
  useEffect(() => {
    if (!selected) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [selected])
  useEffect(() => {
    if (loadAsset) assets.forEach((asset, index) => {
      if (!asset.path) return
      if (asset.path.startsWith('data:image/svg+xml,')) return
      const key = asset.path || `${asset.prompt}:${index}`
      if (requested.current.has(key)) return
      requested.current.add(key)
      void loadAsset(asset.path).then((url) => setImages((current) => ({ ...current, [key]: url }))).catch(() => setFailed((current) => current.includes(key) ? current : [...current, key]))
    })
  }, [assetKey, loadAsset])
  return <section className="my-3 w-full min-w-0 max-w-[680px] overflow-hidden rounded-2xl border border-white/10 bg-[#171b19]">
    <header className="flex items-center justify-between border-b border-white/[0.07] px-3.5 py-2.5"><span className="text-sm font-medium text-white">Generated visuals</span><span className="text-xs text-white/40">{assets.length} {assets.length === 1 ? 'asset' : 'assets'}</span></header>
    {assets.some((asset) => asset.state === 'failed' || asset.state === 'skipped') && <p className="px-3.5 pt-2.5 text-xs text-amber-200" role="status">Images pending — regenerate failed visuals when ready.</p>}
    <div className="grid grid-cols-2 gap-2 p-2.5 sm:grid-cols-3">{assets.map((asset, index) => { const key = asset.path || `${asset.prompt}:${index}`; const image = asset.path?.startsWith('data:image/svg+xml,') ? asset.path : images[key]; return <figure key={key} className="min-w-0 overflow-hidden rounded-xl border border-white/[0.06] bg-black/20">
      {image ? <button type="button" onClick={() => setSelected({ url: image, prompt: asset.prompt })} className="block w-full cursor-zoom-in" aria-label={`View image: ${asset.prompt}`}><img src={image} alt={asset.prompt} loading="lazy" className="aspect-square w-full object-cover" /></button> : <div className="grid aspect-square place-items-center bg-gradient-to-br from-emerald-950/70 via-[#202723] to-black px-2 text-center text-xs text-white/50">{(asset.state === 'pending' || !asset.path) && !failed.includes(key) ? <div className="w-full animate-pulse space-y-2 px-4" aria-label="Image is generating"><div className="mx-auto h-7 w-7 rounded-lg bg-emerald-300/20"/><div className="h-2 rounded bg-white/10"/><div className="mx-auto h-2 w-2/3 rounded bg-white/[0.06]"/></div> : <span><Sparkles className="mx-auto mb-1.5 h-4 w-4 text-emerald-300" />{failed.includes(key) ? 'Preview unavailable' : asset.prompt}</span>}</div>}
      <figcaption className="line-clamp-1 px-2.5 py-2 text-[11px] leading-4 text-white/55" title={assetCaption(asset.prompt)}>{assetCaption(asset.prompt)}</figcaption>
      {onRetry && (asset.state === 'failed' || asset.state === 'skipped' || failed.includes(key)) && <button type="button" disabled={retrying.includes(key)} onClick={() => {
        setRetrying((current) => current.includes(key) ? current : [...current, key])
        void onRetry(asset.prompt).then(() => {
          setImages((current) => { const next = { ...current }; delete next[key]; return next })
          setFailed((current) => current.filter((value) => value !== key))
        }).catch(() => setFailed((current) => current.includes(key) ? current : [...current, key])).finally(() => setRetrying((current) => current.filter((value) => value !== key)))
      }} className="mx-2.5 mb-2 rounded-full bg-[#22c55e] px-3 py-1 text-[12px] font-semibold text-[#082012] disabled:cursor-wait disabled:opacity-60">{retrying.includes(key) ? 'Retrying…' : 'Regenerate'}</button>}
    </figure>})}</div>
    {selected && <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Generated image preview" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null) }}><button type="button" onClick={() => setSelected(null)} aria-label="Close image preview" className="absolute right-5 top-5 grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"><X className="h-5 w-5"/></button><figure className="max-h-full max-w-5xl"><img src={selected.url} alt={selected.prompt} className="max-h-[82vh] max-w-full rounded-2xl object-contain"/><figcaption className="mt-3 text-center text-sm text-white/70">{selected.prompt}</figcaption></figure></div>}
  </section>
}

export function CoreAgentMessage({ content, streamingPreview = '', isStreaming, todos, todoOutcome, onRetryTodos, questionnaire, blueprint, onQuestionnaireSubmit, onBlueprintApprove, onBlueprintNameChange, loadAsset, onRetryAsset, approvalError, compactStream = false, structuredOnly = false, blueprintApproved = false, onOpenPreview, merchantMode = false }: { merchantMode?: boolean; content: string; streamingPreview?: string; isStreaming?: boolean; todos?: CoreTodo[]; todoOutcome?: CoreTodoRunOutcome; onRetryTodos?: () => void; questionnaire?: CoreQuestionnaire; blueprint?: CoreBlueprint; onQuestionnaireSubmit?: (answers: Record<string, string> | null) => void; onBlueprintApprove?: () => Promise<void>; onBlueprintNameChange?: (name: string) => void; loadAsset?: (path: string) => Promise<string>; onRetryAsset?: (prompt: string) => Promise<void>; approvalError?: string; compactStream?: boolean; structuredOnly?: boolean; blueprintApproved?: boolean; onOpenPreview?: () => void }) {
  const blocks = useMemo(() => parseMessage(content).filter((block, index, all) => {
    const prev = all[index - 1]
    return !(block.kind === 'text' && prev?.kind === 'text' && prev.content.trim() === block.content.trim())
  }), [content])
  const previewBlocks = useMemo(() => streamingPreview ? parseMessage(streamingPreview) : [], [streamingPreview])
  const hasQuestionnaireStatus = blocks.some((block) => block.kind === 'status' && /questionnaire/i.test(block.title))
  const hasBlueprintBlock = blocks.some((block) => block.kind === 'blueprint')
  const visibleBlocks = structuredOnly ? blocks.filter((block) => block.kind === 'blueprint') : blocks
  // In a structured build the Activity panel owns progress: tool rows and thought markers stay in its
  // "Technical activity" section, and the agent's running narration collapses into one "Agent notes" entry.
  const textIndexes = merchantMode ? visibleBlocks.map((block, index) => (block.kind === 'text' ? index : -1)).filter((index) => index >= 0) : []
  // The latest agent sentences stay visible as the bold narrative; older ones fold into "Agent notes".
  const hiddenTextIndexes = textIndexes.slice(0, -3)
  // Finished work reads as dim past-tense lines where it happened (Lovable-style). Consecutive operations of
  // the same kind fold into one line; the newest line is the panel's shimmering one while the agent works.
  const threadLines = new Map<number, string>()
  if (merchantMode) {
    let seen = new Set<string>()
    const entries: Array<[number, string]> = []
    visibleBlocks.forEach((block, index) => {
      if (block.kind === 'text') seen = new Set()
      else if (block.kind === 'tool') {
        const category = classifyToolBlock(block.label, block.target)
        if (category && !seen.has(category)) { entries.push([index, category]); seen.add(category) }
      }
    })
    ;(isStreaming ? entries.slice(0, -1) : entries).forEach(([position, category]) => threadLines.set(position, category))
  }
  const planInline = merchantMode && Boolean(blueprint && (onBlueprintApprove || blueprintApproved) && !hasBlueprintBlock)
  const planAnchor = planInline ? visibleBlocks.findIndex((block, position) => block.kind === 'tool' && visibleBlocks.slice(0, position).some((earlier) => earlier.kind === 'text')) : -1
  const planCard = blueprint ? <BlueprintCard key="plan-inline" blueprint={blueprint} onApprove={onBlueprintApprove} onNameChange={onBlueprintNameChange ?? (() => undefined)} approvalError={approvalError} approved={blueprintApproved} onOpenPreview={onOpenPreview} /> : null
  return <div className="w-full min-w-0 max-w-[680px] overflow-x-hidden text-[16px] leading-[1.6] text-white/90">
    {!structuredOnly && !compactStream && isStreaming && content.trim() ? <CoreActivity hasResponse /> : null}
    {visibleBlocks.map((block, index) => {
      const lead = planAnchor === index ? planCard : null
      const node = ((): ReactNode => {
      if (block.kind === 'blueprint') return blueprint && (onBlueprintApprove || blueprintApproved) ? <BlueprintCard key={`blueprint-${index}`} blueprint={blueprint} onApprove={onBlueprintApprove} onNameChange={onBlueprintNameChange ?? (() => undefined)} approvalError={approvalError} approved={blueprintApproved} onOpenPreview={onOpenPreview} /> : null
      if (block.kind === 'asset') {
        if (blocks[index - 1]?.kind === 'asset') return null
        const assets: Array<Extract<MessageBlock, { kind: 'asset' }>> = []
        for (let cursor = index; cursor < blocks.length && blocks[cursor].kind === 'asset'; cursor++) assets.push(blocks[cursor] as Extract<MessageBlock, { kind: 'asset' }>)
        return <GeneratedAssets key={`assets-${index}`} assets={assets} loadAsset={loadAsset} onRetry={onRetryAsset} />
      }
      if (merchantMode && block.kind === 'tool') {
        const line = threadLines.get(index)
        return line ? <p key={`line-${index}`} className="my-3 min-w-0 truncate text-[16px] leading-[22px] text-white/40">{toPastTense(line)}</p> : null
      }
      if (merchantMode && block.kind === 'thought') return null
      if (block.kind === 'thought') {
        // One quiet narration line per run of reasoning; its duration is not
        // reported by Core, so none is shown.
        if (visibleBlocks[index - 1]?.kind === 'thought') return null
        return <p key={`thought-${index}`} className="my-1.5 text-[13px] text-white/45">{block.complete || !isStreaming ? 'Thought' : 'Thinking…'}</p>
      }
      if (block.kind === 'error') return <div key={`error-${index}`} role="alert" className="my-3 min-w-0 rounded-xl border border-red-400/25 bg-red-400/[0.06] px-3.5 py-3"><p className="break-words text-sm font-medium text-red-100">{block.title}</p><details className="mt-1 min-w-0 text-[13px] leading-5 text-white/65"><summary className="w-fit cursor-pointer select-none text-xs text-white/50 hover:text-white/80">Show error details</summary><pre className="mt-2 max-h-64 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words font-sans [overflow-wrap:anywhere]">{block.content.trim()}</pre></details></div>
      if (block.kind === 'tool') {
        const failed = /error|failed|aborted/i.test(block.state)
        const pending = !failed && !/finished|complete/i.test(block.state) && isStreaming
        const row = <span className="flex min-w-0 items-center gap-2 text-[13px] text-white/60"><span className="grid h-4 w-4 shrink-0 place-items-center">{failed ? <TriangleAlert className="h-3.5 w-3.5 text-red-300" /> : pending ? <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-300" /> : <Check className="h-3.5 w-3.5 text-emerald-400/80" />}</span><span className="min-w-0 truncate"><span className="text-white/75">{block.label}</span>{block.target ? <span className="text-white/40"> · {block.target}</span> : null}</span></span>
        if (!block.detail) return <div key={`tool-${index}`} className="my-0.5 px-1 py-0.5">{row}</div>
        return <details key={`tool-${index}`} className="my-0.5 min-w-0"><summary className="cursor-pointer list-none rounded-md px-1 py-0.5 hover:bg-white/[0.04]">{row}</summary><pre className="ml-6 mt-1 max-h-56 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words rounded-md bg-black/25 px-2 py-1.5 font-mono text-[11px] leading-4 text-white/60">{block.detail}</pre></details>
      }
      if (block.kind === 'status') {
        const failed = /error|failed|aborted/i.test(block.state)
        if (compactStream && !failed) return null
        return <div key={`status-${index}`} role={failed ? 'alert' : undefined} className={cn('my-3 flex min-w-0 gap-3 rounded-xl border px-3.5 py-3', failed ? 'border-red-400/20 bg-red-400/[0.05]' : 'border-white/[0.08] bg-[#171b19]')}>
        <span className="mt-0.5 shrink-0 text-emerald-300">{/error|failed|aborted/i.test(block.state) ? <TriangleAlert className="h-4 w-4 text-red-300" /> : /finished|complete/i.test(block.state) ? <CheckCircle2 className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}</span>
        <div className="min-w-0 flex-1"><p className="break-words text-sm font-medium text-white">{hasQuestionnaireStatus && questionnaire ? 'Your answers will guide the build' : block.title}</p>{block.content.trim() && !(hasQuestionnaireStatus && questionnaire) ? <details className="mt-1 min-w-0 text-[13px] leading-5 text-white/55"><summary className="w-fit cursor-pointer select-none text-xs text-white/45 hover:text-white/75">Show details</summary><pre className="mt-2 max-h-64 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words font-sans [overflow-wrap:anywhere]">{block.content.trim()}</pre></details> : null}</div>
      </div>
      }
      if (block.kind === 'output') {
        const failed = /error|failed|aborted/i.test(block.state)
        if (compactStream && !failed) return null
        return <div key={`output-${index}`} role={failed ? 'alert' : undefined} className={cn('my-3 min-w-0 rounded-xl border px-3.5 py-3', failed ? 'border-red-400/25 bg-red-400/[0.06]' : 'border-amber-300/20 bg-amber-300/[0.05]')}><p className={cn('break-words text-sm font-medium', failed ? 'text-red-100' : 'text-amber-100')}>{block.title}</p>{block.content.trim() && <details className="mt-1 min-w-0 text-[13px] leading-5 text-white/60"><summary className="w-fit cursor-pointer select-none text-xs text-white/45 hover:text-white/75">Show error details</summary><pre className="mt-2 max-h-64 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words font-sans [overflow-wrap:anywhere]">{block.content.trim()}</pre></details>}</div>
      }
      if (merchantMode && hiddenTextIndexes.includes(index)) {
        if (index !== hiddenTextIndexes[0]) return null
        const earlier = hiddenTextIndexes.map((position) => (visibleBlocks[position] as { content: string }).content.trim()).filter(Boolean)
        return earlier.length ? <details key={`notes-${index}`} className="my-2 w-full min-w-0 max-w-[680px] rounded-xl border border-white/[0.07] bg-white/[0.02]"><summary className="cursor-pointer list-none px-3 py-2 text-[13px] text-white/50 hover:text-white/80">Agent notes · {earlier.length}</summary><div className="space-y-1.5 px-3 pb-3 text-[13px] leading-6 text-white/60">{earlier.map((note, noteIndex) => <p key={noteIndex} className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{note.replace(/\n{3,}/g, '\n\n')}</p>)}</div></details> : null
      }
      return <NarrativeText key={`text-${index}`} text={block.content} merchant={merchantMode} final={!isStreaming && index === visibleBlocks.findLastIndex((item) => item.kind === 'text')} />
      })()
      return lead ? <Fragment key={`lead-${index}`}>{lead}{node}</Fragment> : node
    })}
    {!structuredOnly && previewBlocks.filter((block): block is Extract<MessageBlock, { kind: 'asset' }> => block.kind === 'asset').map((asset, index) => <GeneratedAssets key={`streaming-asset-${asset.prompt}-${index}`} assets={[asset]} loadAsset={loadAsset} onRetry={onRetryAsset} />)}
    {blueprint && (onBlueprintApprove || blueprintApproved) && !hasBlueprintBlock && !(planInline && planAnchor >= 0) ? <BlueprintCard blueprint={blueprint} onApprove={onBlueprintApprove} onNameChange={onBlueprintNameChange ?? (() => undefined)} approvalError={approvalError} approved={blueprintApproved} onOpenPreview={onOpenPreview} /> : null}
    {!structuredOnly && questionnaire && onQuestionnaireSubmit ? <CoreQuestionnaireCard key={questionnaire.requestId} questionnaire={questionnaire} onSubmit={onQuestionnaireSubmit} /> : null}
    {!structuredOnly && !compactStream && todos?.length ? <CoreTodoProgress todos={todos} outcome={todoOutcome} onRetry={onRetryTodos} /> : null}
  </div>
}

/**
 * Done state for the chat pane: the verified preview, scaled down and
 * non-interactive, with a button that opens the full preview pane.
 */
export function FinishedBuildingCard({ previewUrl, appName, onOpenPreview }: { previewUrl: string; appName?: string; onOpenPreview: () => void }) {
  return <section className="my-3 w-full min-w-0 max-w-[420px] overflow-hidden rounded-2xl border border-white/[0.1] bg-[#202220]" aria-label="Finished building">
    <div className="flex items-center justify-between gap-3 px-4 pb-2.5 pt-3.5"><span className="flex min-w-0 items-center gap-2 text-[15px] font-medium text-white"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" /><span className="truncate">Finished building</span></span>{appName ? <span className="truncate text-xs text-white/40">{appName}</span> : null}</div>
    <button type="button" onClick={onOpenPreview} aria-label="Open the app preview" className="relative mx-3 mb-3 block aspect-[16/9] w-[calc(100%-1.5rem)] overflow-hidden rounded-xl border border-white/[0.08] bg-white">
      <iframe src={previewUrl} title="App preview thumbnail" aria-hidden="true" tabIndex={-1} loading="lazy" sandbox="allow-same-origin allow-scripts" className="pointer-events-none absolute left-0 top-0 h-[400%] w-[400%] origin-top-left scale-[0.25] border-0" />
    </button>
  </section>
}
