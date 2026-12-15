import assert from 'node:assert/strict'
import test from 'node:test'
import { isRunSilent, latestTurnFinishedAt, silentRunMs } from './run-silence.ts'

const at = (iso) => ({ ts: iso })
const now = Date.parse('2026-11-22T10:10:00Z')

test('a run with a recent event is live', () => {
  assert.equal(isRunSilent('running', [at('2026-11-22T10:08:30Z')], now), false)
})

test('a non-terminal run silent for minutes is treated as interrupted, not Working', () => {
  // Step 2: reopening a project after the stack restarted showed "Working" for a dead run.
  assert.equal(isRunSilent('running', [at('2026-11-22T10:01:00Z'), at('2026-11-22T10:03:00Z')], now), true)
})

test('completed and waiting_for_user runs are never reported silent', () => {
  assert.equal(isRunSilent('completed', [at('2026-11-22T09:00:00Z')], now), false)
  assert.equal(isRunSilent('waiting_for_user', [at('2026-11-22T09:00:00Z')], now), false)
})

test('no events or bad timestamps do not mark a run silent', () => {
  assert.equal(isRunSilent('running', [], now), false)
  assert.equal(isRunSilent('running', undefined, now), false)
  assert.equal(silentRunMs([{ ts: 'not a date' }], now), 0)
})

test('only the latest turn of a run counts as finished', () => {
  const ev = (type, ts) => ({ type, ts })
  assert.equal(latestTurnFinishedAt([ev('run.started', 'a'), ev('run.worker.completed', 'b')]), 'b')
  // A follow-up message continued the run: the first turn\'s completion must not end it.
  assert.equal(latestTurnFinishedAt([ev('run.started', 'a'), ev('run.worker.completed', 'b'), ev('run.started', 'c')]), undefined)
  assert.equal(latestTurnFinishedAt([ev('run.started', 'a'), ev('run.worker.completed', 'b'), ev('run.started', 'c'), ev('run.worker.completed', 'd')]), 'd')
  assert.equal(latestTurnFinishedAt(undefined), undefined)
})
