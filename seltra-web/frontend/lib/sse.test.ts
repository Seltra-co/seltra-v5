import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSseFrames } from './sse.ts'

test('parses complete frames, skips comments, keeps a partial frame for later', () => {
  const seen: Array<[string, string]> = []
  const rest = parseSseFrames('event: ready\ndata: {}\n\n: ping\n\nevent: activity\ndata: {"type":"payment_received"}\n\nevent: activ', (event, data) => seen.push([event, data]))
  assert.deepEqual(seen, [['ready', '{}'], ['activity', '{"type":"payment_received"}']])
  assert.equal(rest, 'event: activ')
})

test('a frame split across chunks is parsed once whole', () => {
  const seen: string[] = []
  let buffer = parseSseFrames('event: activity\ndata: {"ty', (_e, data) => seen.push(data))
  assert.equal(seen.length, 0)
  buffer = parseSseFrames(buffer + 'pe":"x"}\r\n\r\n', (_e, data) => seen.push(data))
  assert.deepEqual(seen, ['{"type":"x"}'])
  assert.equal(buffer, '')
})
