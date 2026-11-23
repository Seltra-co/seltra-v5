import assert from 'node:assert/strict'
import test from 'node:test'
import { waitForPreview } from './preview-probe.mjs'

test('returns ready after a not-ready probe', async () => {
  let calls = 0
  const outcome = await waitForPreview({
    probe: async () => (++calls === 1 ? { ready: false, status: 0 } : { ready: true, status: 200 }),
    isCurrent: () => true,
    sleep: async () => undefined,
  })
  assert.equal(outcome.kind, 'ready')
  assert.equal(outcome.attempts, 2)
})

test('treats a missing probe route as terminal and does not retry', async () => {
  let calls = 0
  const outcome = await waitForPreview({
    probe: async () => {
      calls += 1
      throw Object.assign(new Error('Not found'), { status: 404 })
    },
    isCurrent: () => true,
    sleep: async () => undefined,
  })
  assert.equal(outcome.kind, 'failed')
  assert.equal(outcome.attempts, 1)
  assert.equal(calls, 1)
})

test('ends on repeated server errors with one terminal result', async () => {
  let terminalEvents = 0
  const outcome = await waitForPreview({
    probe: async () => ({ ready: false, status: 503 }),
    isCurrent: () => true,
    sleep: async () => undefined,
  })
  if (outcome.kind === 'failed') terminalEvents += 1
  assert.equal(outcome.kind, 'failed')
  assert.equal(outcome.attempts, 3)
  assert.equal(terminalEvents, 1)
})

test('ends a hanging probe at the preview deadline', async () => {
  const outcome = await waitForPreview({
    probe: () => new Promise(() => {}),
    isCurrent: () => true,
    timeoutMs: 100,
  })

  assert.equal(outcome.kind, 'failed')
  assert.equal(outcome.attempts, 1)
  assert.match(outcome.reason, /within 1 seconds/)
})

test('caps attempts when preview never becomes ready', async () => {
  let calls = 0
  const outcome = await waitForPreview({
    probe: async () => {
      calls += 1
      return { ready: false, status: 503 }
    },
    isCurrent: () => true,
    maxAttempts: 2,
    sleep: async () => undefined,
  })
  assert.equal(outcome.kind, 'failed')
  assert.equal(outcome.attempts, 2)
  assert.equal(calls, 2)
})

test('cancels after the Core generation changes', async () => {
  let current = true
  const outcome = await waitForPreview({
    probe: async () => {
      current = false
      return { ready: false, status: 0 }
    },
    isCurrent: () => current,
    sleep: async () => undefined,
  })
  assert.equal(outcome.kind, 'cancelled')
})
