import assert from 'node:assert/strict'
import test from 'node:test'
import { getCoreWatchdogDecision, shouldArmCoreWatchdog } from './core-watchdog.mjs'

test('a silent but active Core run becomes visibly stalled before the hard cap', () => {
  assert.equal(
    getCoreWatchdogDecision({
      now: 30_000,
      armedAt: 0,
      lastFrameAt: 9_999,
      coreActive: true,
    }),
    'stalled',
  )
})

test('frames of any channel reset the idle watchdog', () => {
  assert.equal(
    getCoreWatchdogDecision({
      now: 30_000,
      armedAt: 0,
      lastFrameAt: 29_999,
      coreActive: true,
    }),
    'waiting',
  )
})

test('the watchdog arms only for a dispatch-accepted run', () => {
  assert.equal(shouldArmCoreWatchdog({
    sending: true,
    workflowRunId: 'run-1',
    acceptedRunId: '',
  }), false)
  assert.equal(shouldArmCoreWatchdog({
    sending: true,
    workflowRunId: 'run-1',
    acceptedRunId: 'run-2',
  }), false)
  assert.equal(shouldArmCoreWatchdog({
    sending: true,
    workflowRunId: 'run-1',
    acceptedRunId: 'run-1',
  }), true)
})

test('a visible pending input suspends the watchdog', () => {
  assert.equal(
    getCoreWatchdogDecision({
      now: 130_000,
      armedAt: 0,
      lastFrameAt: 0,
      pendingUserInput: true,
      coreActive: false,
    }),
    'suspended',
  )
})

test('an inactive Core run or silence through the hard cap permits terminal failure', () => {
  assert.equal(
    getCoreWatchdogDecision({
      now: 30_000,
      armedAt: 0,
      lastFrameAt: 0,
      coreActive: false,
    }),
    'failed',
  )
  assert.equal(
    getCoreWatchdogDecision({
      now: 120_000,
      armedAt: 0,
      lastFrameAt: 0,
      coreActive: true,
    }),
    'failed',
  )
  assert.equal(
    getCoreWatchdogDecision({
      now: 219_999,
      armedAt: 0,
      lastFrameAt: 100_000,
      coreActive: true,
    }),
    'stalled',
  )
  assert.equal(
    getCoreWatchdogDecision({
      now: 220_000,
      armedAt: 0,
      lastFrameAt: 100_000,
      coreActive: true,
    }),
    'failed',
  )
})

test('one frame per second for ten minutes never reaches the hard cap', () => {
  let lastFrameAt = 0
  for (let now = 1_000; now <= 10 * 60_000; now += 1_000) {
    lastFrameAt = now
    const decision = getCoreWatchdogDecision({
      now,
      armedAt: 0,
      lastFrameAt,
      coreActive: true,
    })
    assert.notEqual(decision, 'failed', `failed at ${now}ms`)
  }
})

test('a completed Core run is not mislabeled as a no-response failure', () => {
  assert.equal(
    getCoreWatchdogDecision({
      now: 120_000,
      armedAt: 0,
      lastFrameAt: 0,
      coreActive: false,
      coreCompleted: true,
    }),
    'completed',
  )
})
