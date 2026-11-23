import assert from 'node:assert/strict'
import test from 'node:test'
import { isSilentCoreChannel } from './core-silent-channels.mjs'

test('hides non-user-facing Core channels while surfacing failures', () => {
  for (const channel of ['telemetry:event', 'chat:stream:chunk', 'window:query-invalidations', 'distributed-machine:snapshot']) {
    assert.equal(isSilentCoreChannel(channel, {}), true)
  }
  assert.equal(isSilentCoreChannel('telemetry:event', { eventName: 'local_agent:file_edit_retry' }), false)
  assert.equal(isSilentCoreChannel('distributed-machine:operation-outcome', { ok: false }), false)
  assert.equal(isSilentCoreChannel('distributed-machine:operation-outcome', { ok: true }), true)
})
