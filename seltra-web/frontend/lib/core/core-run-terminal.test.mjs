import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { terminalCoreFailure } from './core-run-terminal.mjs'

const run6 = JSON.parse(readFileSync(
  new URL('../../../../bench/out/step-2-seltra-integration/run-6.json', import.meta.url),
  'utf8',
))

test('Run 6 tool validation failures and empty output produce a visible terminal failure', () => {
  const reason = run6.observations.exactToolErrors.join('\n')
  const failure = terminalCoreFailure({
    outcome: 'completed',
    hasBlueprint: false,
    hasSource: run6.observations.normalAppSourceWriteConfirmed,
    error: reason,
  })
  assert.deepEqual(failure, { reason })
  assert.match(failure.reason, /planning_questionnaire/)
  assert.match(failure.reason, /write_app_blueprint/)
})

test('a completed blueprint or app source remains eligible for preview finalization', () => {
  assert.equal(terminalCoreFailure({
    outcome: 'completed',
    hasBlueprint: true,
    hasSource: false,
  }), null)
  assert.equal(terminalCoreFailure({
    outcome: 'completed',
    hasBlueprint: false,
    hasSource: true,
  }), null)
})

test('telemetry-confirmed source edits count as successful app output', () => {
  assert.equal(terminalCoreFailure({
    outcome: 'completed',
    hasBlueprint: false,
    hasSource: true,
  }), null)
})

test('a user-input checkpoint is not treated as an empty failed build', () => {
  assert.equal(terminalCoreFailure({
    outcome: 'completed',
    hasBlueprint: false,
    hasSource: false,
    awaitingUser: true,
  }), null)
})

test("an approved build that wrote no app source fails even with a blueprint and a preview", () => {
  const failure = terminalCoreFailure({ outcome: "completed", hasBlueprint: true, hasSource: true, expectedBuild: true, appSourceWritten: false })
  assert.match(failure.reason, /before any app code was written/)
  assert.equal(terminalCoreFailure({ outcome: "completed", hasBlueprint: true, hasSource: true, expectedBuild: true, appSourceWritten: true }), null)
  assert.equal(terminalCoreFailure({ outcome: "completed", hasBlueprint: true, hasSource: true, expectedBuild: false, appSourceWritten: false }), null)
})

test('a Chat turn that wrote nothing is not a failed build', () => {
  assert.equal(terminalCoreFailure({ outcome: 'completed', hasBlueprint: false, hasSource: false, conversation: true }), null)
  assert.match(terminalCoreFailure({ outcome: 'errored', hasBlueprint: false, hasSource: false, conversation: true, error: 'x' }).reason, /x/)
})
