import assert from 'node:assert/strict'
import test from 'node:test'
import { isSourceTelemetryEvent } from './core-source-evidence.mjs'

test('source telemetry accepts successful edit variants with source paths', () => {
  for (const eventName of ['local_agent:search_replace:success', 'local_agent:write:success', 'local_agent:write_file:success', 'local_agent:edit_file_success']) {
    assert.equal(isSourceTelemetryEvent({ eventName, properties: { filePath: 'src/page.tsx' } }), true, eventName)
  }
})

test('source telemetry rejects failed, non-source, and missing path events', () => {
  assert.equal(isSourceTelemetryEvent({ eventName: 'local_agent:write:failed', properties: { filePath: 'src/page.tsx' } }), false)
  assert.equal(isSourceTelemetryEvent({ eventName: 'local_agent:write:success', properties: { filePath: 'README.md' } }), false)
  assert.equal(isSourceTelemetryEvent({ eventName: 'local_agent:write:success', properties: {} }), false)
})
