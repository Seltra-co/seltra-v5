import { test } from 'node:test'
import assert from 'node:assert/strict'
import fixture from '../../fixtures/run-886a3fb3.json' with { type: 'json' }
import freshFixture from '../../fixtures/f3b49baa-86d8-472f-bd4d-56577cd9fd1c.run-events.json' with { type: 'json' }
import { canonicalPhase, elapsedActiveMs, groupQuestionnaires, groupToolCalls, mergeRunRecords, normalizeRunRecord, parsePayload, summarizeActivity } from './model.ts'
import { applyWorkflowEvent, restoreWorkflowEvents } from '../builder/run-events.ts'
import { failureText } from './failure-text.mjs'

const records = fixture.map((event) => normalizeRunRecord(event)).filter((event): event is NonNullable<typeof event> => Boolean(event))

test('replay is seq ordered, idempotent, and tolerant of string or malformed payloads', () => {
  const shuffled = [...records].reverse()
  const replayed = mergeRunRecords([], shuffled)
  assert.deepEqual(replayed.map((event) => event.seq), records.map((event) => event.seq))
  assert.equal(mergeRunRecords(replayed, replayed).length, replayed.length)
  assert.equal(normalizeRunRecord({ ...fixture[0], eventKey: null })?.seq, 1)
  assert.deepEqual(parsePayload('{"ok":true}'), { ok: true })
  assert.deepEqual(parsePayload('{oops'), { _invalidPayload: true })
  assert.equal(normalizeRunRecord({ ...fixture[0], payload: 'invalid' })?.payload._invalidPayload, true)
})

test('sample replay derives the fixture facts without promoting image-attempt failure to run failure', () => {
  const result = summarizeActivity(records)
  assert.equal(canonicalPhase('verifying'), 'verify')
  assert.equal(new Set(records.map((event) => event.type)).has('blueprint.approved'), true)
  assert.equal(records.filter((event) => event.type === 'questionnaire.answered').length, 5)
  assert.equal(result.slots.length, 3)
  assert.equal(result.slots.filter(([, payload]) => payload.state === 'generated' || payload.url).length, 3)
  assert.equal(result.attempts, 18)
  assert.equal(result.failures, 1)
  assert.equal(result.retryCount, 8)
  assert.equal(result.retryPaths.length, 8)
  assert.equal(result.retryGroups.length, 1)
  assert.equal(result.retryGroups[0].count, 8)
  assert.equal(result.todos.length, 8)
  assert.equal(result.todoDone, 0)
  assert.equal(result.todos.filter((todo) => todo.status === 'in_progress').length, 1)
  assert.equal(result.todos.filter((todo) => todo.status === 'pending').length, 7)
  assert.equal(result.status, 'finished_with_issues')
  assert.equal(records.find((event) => event.type === 'run.interrupted')?.payload.ttlSeconds, 900)
  assert.ok(elapsedActiveMs(records) < Date.parse(records.at(-1)!.ts) - Date.parse(records[0].ts))
})

test('null event keys dedupe using run id and sequence', () => {
  const interrupted = records.find((event) => event.type === 'run.interrupted')!
  const withoutKey = { ...interrupted, eventKey: null }
  const state = mergeRunRecords([], [withoutKey, withoutKey])
  assert.equal(state.length, 1)
})

test('workflow SSE reducer accepts filtered seq gaps, late events, and duplicates', () => {
  const base = { runId: 'run-a', ts: new Date(0).toISOString(), phase: 'building' as const, type: 'status' as const, payload: {} }
  const first = { ...base, seq: 1 }
  const third = { ...base, seq: 3 }
  const second = { ...base, seq: 2 }
  const state = applyWorkflowEvent(applyWorkflowEvent([first], third), second)
  assert.deepEqual(state.map((event) => event.seq), [1, 2, 3])
  assert.equal(applyWorkflowEvent(state, third).length, 3)
})

test('workflow SSE reducer replaces with a newer run and drops a late event from the older run', () => {
  const oldRun = { runId: 'run-old', seq: 10, ts: '2026-11-20T10:00:00.000Z', phase: 'building' as const, type: 'status' as const, payload: {} }
  const newRun = { ...oldRun, runId: 'run-new', seq: 1, ts: '2026-11-20T10:01:00.000Z' }
  const replaced = applyWorkflowEvent([oldRun], newRun)
  assert.deepEqual(replaced.map((event) => event.runId), ['run-new'])
  const late = { ...oldRun, seq: 11, ts: '2026-11-20T09:59:00.000Z' }
  const originalDebug = console.debug
  let logged = false
  console.debug = (...args: unknown[]) => { logged ||= String(args[0]).includes('dropped late event') }
  try { assert.equal(applyWorkflowEvent(replaced, late), replaced) } finally { console.debug = originalDebug }
  assert.equal(logged, true)
})

test('optimistic browser events reconcile by event key without advancing the server sequence', () => {
  const optimistic = { runId: 'run-a', seq: 0, ts: '2026-11-21T00:00:00.000Z', phase: 'building' as const, type: 'status' as const, payload: {}, eventKey: 'evt-1', sourceType: 'questionnaire.answered', sourcePayload: { answer: 'yes' }, pending: true }
  const stored = { ...optimistic, seq: 7, pending: undefined }
  const echoed = applyWorkflowEvent([], optimistic)
  assert.equal(echoed[0].pending, true)
  const reconciled = applyWorkflowEvent(echoed, stored)
  assert.equal(reconciled.length, 1)
  assert.equal(reconciled[0].seq, 7)
  assert.equal(reconciled[0].pending, undefined)
})

test('fresh-run replay groups questionnaire attempts, merges tool calls, and preserves failure detail', () => {
  const events = freshFixture.map((event) => normalizeRunRecord(event)).filter((event): event is NonNullable<typeof event> => Boolean(event))
  const questionnaires = groupQuestionnaires(events)
  assert.equal(questionnaires.length, 2)
  assert.equal(questionnaires[0].answered.length, 5)
  assert.equal(questionnaires[1].skipped, true)
  const calls = groupToolCalls(events)
  assert.equal(calls.length, 6)
  const blueprintFailures = calls.filter(({ event }) => event.payload.name === 'write_app_blueprint' && event.payload.state === 'error')
  assert.equal(blueprintFailures.length, 3)
  const failed = events.find((event) => event.type === 'run.failed')!
  assert.equal(failureText(failed.payload), 'Core completed without writing a blueprint or app source.')
})

test('failureText supports all four persisted error keys', () => {
  for (const key of ['message', 'error', 'reason', 'user_message']) assert.equal(failureText({ [key]: 'specific failure' }), 'specific failure')
})

test('terminal replay retains only the latest 2,000 output chunks', () => {
  const lines = Array.from({ length: 5000 }, (_, index) => normalizeRunRecord({ runId: 'terminal-run', seq: index + 1, ts: new Date(index).toISOString(), type: 'terminal.output', payload: { chunk: `line ${index}` } })!).filter(Boolean)
  const replay = mergeRunRecords([], lines)
  assert.equal(replay.length, 2000)
  assert.equal(replay[0].payload.chunk, 'line 3000')
  assert.equal(replay.at(-1)?.payload.chunk, 'line 4999')
  const restored = restoreWorkflowEvents('terminal-run', lines)
  assert.equal(restored.filter((event) => event.sourceType === 'terminal.output').length, 2000)
  assert.equal(restored.at(-1)?.trimmedTerminalLines, 3000)
})

test('a verified run.completed is complete even when the agent never ticked its own checklist', () => {
  const base = { runId: 'r', ts: '2026-11-27T05:00:00Z', agent: 'builder', phase: 'build' }
  const make = (seq: number, type: string, payload: Record<string, unknown>) => normalizeRunRecord({ ...base, id: `r:${seq}`, seq, eventKey: `k${seq}`, type, payload })!
  const todos = make(1, 'step.progress', { todos: [{ id: 'a', status: 'pending', content: 'Build the shell' }] })
  const completed = make(2, 'run.completed', { outcome: 'completed' })
  assert.equal(summarizeActivity([todos, completed]).status, 'completed')
  // Without the backend's verified completion, an unfinished checklist still means "finished with issues".
  assert.equal(summarizeActivity([todos, make(2, 'run.worker.completed', { error: null })]).status, 'finished_with_issues')
  // A failed preview always wins.
  assert.equal(summarizeActivity([todos, completed, make(3, 'preview.failed', {})]).status, 'finished_with_issues')
})
