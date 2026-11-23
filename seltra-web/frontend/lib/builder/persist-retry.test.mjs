import assert from 'node:assert/strict'
import test from 'node:test'
import { isRetryablePersistFailure, persistWithRetry } from './persist-retry.ts'

const noSleep = async () => {}

test('network errors and 5xx/408/429 are retryable; other 4xx and success are not', () => {
  assert.equal(isRetryablePersistFailure({ error: 'fetch failed' }), true)
  assert.equal(isRetryablePersistFailure({ error: 'HTTP 502', status: 502 }), true)
  assert.equal(isRetryablePersistFailure({ error: 'HTTP 503', status: 503 }), true)
  assert.equal(isRetryablePersistFailure({ error: 'HTTP 429', status: 429 }), true)
  assert.equal(isRetryablePersistFailure({ error: 'HTTP 408', status: 408 }), true)
  // Step 2: invalid file-write evidence (409) must not be repeated forever.
  assert.equal(isRetryablePersistFailure({ error: 'File-write evidence is invalid.', status: 409 }), false)
  assert.equal(isRetryablePersistFailure({ error: 'Invalid Bearer', status: 401 }), false)
  assert.equal(isRetryablePersistFailure({ error: 'HTTP 404', status: 404 }), false)
  assert.equal(isRetryablePersistFailure({ error: null }), false)
  assert.equal(isRetryablePersistFailure({ error: null, aborted: true }), false)
})

test('a Backend restart (network error, then 502, then success) is ridden out', async () => {
  const results = [{ error: 'fetch failed' }, { error: 'HTTP 502', status: 502 }, { error: null }]
  const delays = []
  const outcome = await persistWithRetry(async () => results.shift(), {
    sleep: async (ms) => { delays.push(ms) },
    delaysMs: [10, 20, 30],
  })
  assert.equal(outcome.error, null)
  assert.equal(outcome.attempts, 3)
  assert.deepEqual(delays, [10, 20])
})

test('gives up after the configured delays and returns the last failure', async () => {
  let calls = 0
  const outcome = await persistWithRetry(async () => { calls += 1; return { error: 'HTTP 503', status: 503 } }, { sleep: noSleep, delaysMs: [1, 1] })
  assert.equal(calls, 3)
  assert.equal(outcome.attempts, 3)
  assert.equal(outcome.status, 503)
})

test('a permanent failure is returned immediately without retrying', async () => {
  let calls = 0
  const outcome = await persistWithRetry(async () => { calls += 1; return { error: 'File-write evidence is invalid.', status: 409 } }, { sleep: noSleep })
  assert.equal(calls, 1)
  assert.equal(outcome.attempts, 1)
  assert.equal(outcome.status, 409)
})
