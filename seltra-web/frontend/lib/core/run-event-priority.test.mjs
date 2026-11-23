import assert from 'node:assert/strict'
import test from 'node:test'
import { isPriorityRunEvent } from './run-event-priority.mjs'

test('only failure and stop events bypass the non-terminal event queue', () => {
  for (const type of ['run.failed', 'run.stopped', 'preview.failed']) {
    assert.equal(isPriorityRunEvent(type), true)
  }
  for (const type of ['run.worker.completed', 'run.completed', 'step.progress']) {
    assert.equal(isPriorityRunEvent(type), false)
  }
})
