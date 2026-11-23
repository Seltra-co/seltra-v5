import assert from 'node:assert/strict'
import test from 'node:test'
import { clampRunPayload, clampUtf8Text } from './run-payload.mjs'

test('clamps long strings and bounds persisted payloads below the API limit', () => {
  const payload = clampRunPayload({ detail: 'x'.repeat(100_000), coreFrameDiagnostics: Array.from({ length: 50 }, (_, i) => ({ preview: String(i).repeat(1000) })) })
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) < 30_000)
  assert.match(payload.detail, /…\[truncated \d+ bytes\]$/)
})

test('uses UTF-8 bytes and enforces the 30000 byte ceiling for nested events', () => {
  const payload = clampRunPayload({ detail: '😀'.repeat(50_000), nested: { tail: 'x'.repeat(50_000) } })
  assert.ok(Buffer.byteLength(JSON.stringify(payload), 'utf8') <= 30_000)
  assert.match(payload.detail, /truncated \d+ bytes/)
})

test('message content is clipped by UTF-8 bytes with an accurate truncation marker', () => {
  const content = clampUtf8Text('😀'.repeat(50_000), 28_000)
  assert.ok(Buffer.byteLength(content, 'utf8') <= 28_000)
  assert.match(content, /…\[truncated \d+ bytes\]$/)
  const body = JSON.stringify({ role: 'assistant', content })
  assert.ok(Buffer.byteLength(body, 'utf8') <= 30_000)
})

test('removes diagnostics from assets and caps terminal diagnostics to ten frames', () => {
  const frames = Array.from({ length: 50 }, (_, i) => ({ id: i }))
  assert.equal('coreFrameDiagnostics' in clampRunPayload({ type: 'asset.failed', coreFrameDiagnostics: frames }), false)
  assert.deepEqual(clampRunPayload({ type: 'run.failed', coreFrameDiagnostics: frames }).coreFrameDiagnostics, frames.slice(-10))
})

test('projects errorDetail to bounded fields and does not retain a transcript', () => {
  const payload = clampRunPayload({ errorDetail: 'private model transcript '.repeat(100), message: 'Build failed', stderrTail: 'stderr '.repeat(1000), transcript: 'must be removed', runId: 'run-1', coreTraceId: 'trace-1' })
  assert.equal(payload.errorDetail.code, 'RUN_FAILED')
  assert.equal(payload.errorDetail.message, 'Build failed')
  assert.ok(Buffer.byteLength(payload.errorDetail.tail, 'utf8') <= 4_000)
  assert.match(payload.errorDetail.tail, /truncated \d+ bytes/)
  assert.equal(payload.errorDetail.runId, 'run-1')
  assert.equal(payload.errorDetail.coreTraceId, 'trace-1')
  assert.equal('transcript' in payload, false)
})
