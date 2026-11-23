import assert from 'node:assert/strict'
import test from 'node:test'
import { coreFrameActivity, deriveAgentActivity, mergeCoreActivity } from './core-activity.ts'

test('groups successful source edits into one activity row', () => {
  const first = coreFrameActivity('telemetry:event', { eventName: 'local_agent:search_replace:success', properties: { filePath: 'src/pages/Home.tsx' } }, 1)
  const next = coreFrameActivity('telemetry:event', { eventName: 'local_agent:write_file:success', properties: { filePath: 'src/App.tsx' } }, 2)
  assert.ok(first && next)
  const merged = mergeCoreActivity([first], next)
  assert.equal(merged.length, 1)
  assert.equal(merged[0].label, 'Edited 2 files')
  assert.equal(merged[0].detail, 'latest: src/App.tsx')
})

test('telemetry edit and retry activity are visible and derive truthful states', () => {
  const edit = coreFrameActivity('telemetry:event', { eventName: 'local_agent:search_replace:success', properties: { filePath: 'src/App.tsx' } }, 10)
  const retry = coreFrameActivity('telemetry:event', { eventName: 'local_agent:file_edit_retry', properties: { filePath: 'src/App.tsx' } }, 11)
  assert.equal(edit?.phase, 'working')
  assert.equal(edit?.label, 'Editing src/App.tsx')
  assert.equal(retry?.status, 'failed')
  assert.equal(retry?.label, 'Retrying edit')
  assert.equal(deriveAgentActivity([{ channel: 'telemetry:event', payload: { eventName: 'local_agent:write:success', path: 'src/App.tsx' }, at: 10 }]).phase, 'working')
})

test('failures and terminal frames remove the orb; unknown history shows truthful working', () => {
  assert.equal(coreFrameActivity('distributed-machine:operation-outcome', { ok: false, code: 'FAILED', message: 'real reason' }, 1)?.phase, 'error')
  assert.equal(deriveAgentActivity([{ channel: 'run.worker.completed', payload: {}, at: 2 }]).orb, null)
  assert.deepEqual(deriveAgentActivity([], 3), { phase: 'working', orb: 'working', label: 'Working', startedAt: 3, lastEventAt: 3 })
})

test('run-activity frames (tool start/finish, heartbeat) do not become raw channel-named rows', () => {
  // Step 2 shakedown: rows labelled "agent-tool:run-activity" with a stuck spinner.
  assert.equal(coreFrameActivity('agent-tool:run-activity', { type: 'heartbeat', chatId: 1 }, 5), null)
  assert.equal(coreFrameActivity('agent-tool:run-activity', { type: 'tool.started', name: 'write_file', toolCallId: 'a' }, 5), null)
  assert.equal(coreFrameActivity('agent-tool:todos-update', { chatId: 1, todos: [] }, 5), null)
})

test('repeated frames for the same event update one row instead of duplicating its key', () => {
  // Regression for Step 2 run 10: identical tool frames produced 75
  // "two children with the same key" React errors.
  const payload = { ts: 1795260618099, toolName: 'read_file' }
  const first = coreFrameActivity('agent-tool:read', payload, 5)
  const again = coreFrameActivity('agent-tool:read', payload, 6)
  assert.ok(first && again)
  assert.equal(first.id, again.id)
  const merged = mergeCoreActivity(mergeCoreActivity([], first), again)
  assert.equal(merged.length, 1)
  assert.equal(new Set(merged.map((entry) => entry.id)).size, merged.length)
})
