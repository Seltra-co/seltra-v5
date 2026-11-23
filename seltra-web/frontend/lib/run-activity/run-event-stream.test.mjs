import assert from 'node:assert/strict'
import test from 'node:test'
import { createRunEventStream } from './run-event-stream.mjs'

const event = (seq, sourceType = 'tool.finished') => ({ runId: 'run-a', seq, ts: new Date(1_700_000_000_000 + seq).toISOString(), phase: 'building', type: 'status', payload: {}, sourceType })
const response = (text = '') => new Response(new ReadableStream({ start(controller) { if (text) controller.enqueue(new TextEncoder().encode(text)); controller.close() } }))
const sse = (value) => `id: ${value.seq}\nevent: run-event\ndata: ${JSON.stringify(value)}\n\n`
const options = (overrides = {}) => ({
  runId: 'run-a', fetchSnapshot: async () => [], connect: async () => response(),
  onSnapshot: () => undefined, onEvent: () => undefined, onConnection: () => undefined,
  sleep: async () => undefined, random: () => 0, ...overrides,
})

test('delivers run events without a sending flag', async () => {
  const received = []
  const stream = createRunEventStream(options({ connect: async () => response(sse(event(1))), onEvent: (value) => received.push(value) }))
  await stream.ready
  assert.equal(received[0].seq, 1)
  assert.equal(stream.lastSeq, 1)
})

test('keeps delivering terminal details until the server completes', async () => {
  const received = []
  const stream = createRunEventStream(options({ connect: async () => response(sse(event(1, 'run.failed'))), onEvent: (value) => received.push(value) }))
  await stream.ready
  assert.equal(stream.terminalSeen, true)
  assert.equal(received[0].sourceType, 'run.failed')
})

test('stopping a prior project stream prevents it from changing the replacement', async () => {
  let oldEvents = 0
  const old = createRunEventStream(options({ connect: async () => { throw new Error('offline') }, onEvent: () => oldEvents++ }))
  old.stop()
  let newEvents = 0
  const next = createRunEventStream(options({ runId: 'run-b', connect: async () => response(sse({ ...event(1), runId: 'run-b' })), onEvent: () => newEvents++ }))
  await Promise.all([old.ready, next.ready])
  assert.equal(oldEvents, 0)
  assert.equal(newEvents, 1)
})

test('reconciles once more after terminal event and server completion', async () => {
  let snapshots = 0
  const stream = createRunEventStream(options({
    fetchSnapshot: async () => { snapshots++; return snapshots === 1 ? [] : [event(1, 'run.failed')] },
    connect: async () => response(sse(event(1, 'run.failed'))),
  }))
  await stream.ready
  assert.equal(snapshots, 2)
  assert.equal(stream.terminalSeen, true)
})

test('reconnects with Last-Event-ID after a dropped connection', async () => {
  const headers = []
  let calls = 0
  const stream = createRunEventStream(options({
    fetchSnapshot: async () => [event(2)],
    connect: async (_runId, lastSeq) => {
      headers.push(lastSeq)
      calls++
      if (calls === 1) throw new Error('connection dropped')
      return response(sse(event(3)))
    },
  }))
  await stream.ready
  assert.deepEqual(headers, [2, 2])
})
