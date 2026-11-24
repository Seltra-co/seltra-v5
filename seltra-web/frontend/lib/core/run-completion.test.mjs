import assert from 'node:assert/strict'
import test from 'node:test'
import { decideRunCompletion, isTerminalState, nextRunState } from './run-completion.mjs'

const built = { outcome: 'completed', hasBlueprint: true, approved: true, hasSource: true, previewVerified: true, unfinishedTodos: 0 }

test('a plan-only turn ends awaiting approval, never completed', () => {
  assert.equal(decideRunCompletion({ outcome: 'completed', hasBlueprint: true, approved: false, hasSource: false }).state, 'awaiting_approval')
  assert.equal(decideRunCompletion({ outcome: 'completed', awaitingUser: true }).state, 'awaiting_approval')
})

test('an approved build completes only with source, a finished plan and a verified preview', () => {
  assert.equal(decideRunCompletion(built).state, 'completed')
  assert.equal(decideRunCompletion({ ...built, previewVerified: false }).state, 'incomplete')
  assert.equal(decideRunCompletion({ ...built, unfinishedTodos: 2 }).state, 'incomplete')
})

test('a turn that ends with nothing built is a failure, not a success', () => {
  const result = decideRunCompletion({ outcome: 'completed', hasBlueprint: true, approved: true, hasSource: false })
  assert.equal(result.state, 'failed')
  assert.match(result.reason ?? '', /without writing any app source/)
})

test('a preview URL for a scaffold is not enough: no source means no completion', () => {
  assert.notEqual(decideRunCompletion({ outcome: 'completed', hasBlueprint: true, approved: true, hasSource: false, previewVerified: true }).state, 'completed')
})

test('errors and stops are distinguished and keep their reason', () => {
  assert.deepEqual(decideRunCompletion({ outcome: 'errored', error: 'model 403' }), { state: 'failed', reason: 'model 403' })
  assert.equal(decideRunCompletion({ outcome: 'cancelled' }).state, 'cancelled')
  assert.equal(decideRunCompletion({ outcome: 'stopped' }).state, 'cancelled')
  assert.equal(decideRunCompletion({ outcome: 'weird' }).state, 'failed')
})

test('terminal states are monotonic: late events and reconnects cannot overwrite them', () => {
  for (const terminal of ['completed', 'failed', 'cancelled']) {
    assert.equal(isTerminalState(terminal), true)
    for (const late of ['running', 'awaiting_approval', 'incomplete', 'completed', 'failed', 'cancelled']) {
      assert.equal(nextRunState(terminal, late), terminal)
    }
  }
  assert.equal(nextRunState('running', 'awaiting_approval'), 'awaiting_approval')
  assert.equal(nextRunState('awaiting_approval', 'running'), 'running')
  assert.equal(nextRunState(undefined, 'running'), 'running')
})

test('reloading a completed run replays the same decision and so cannot start another build', () => {
  const first = decideRunCompletion(built)
  const afterReload = nextRunState(first.state, decideRunCompletion({ ...built, previewVerified: false }).state)
  assert.equal(afterReload, 'completed')
})
