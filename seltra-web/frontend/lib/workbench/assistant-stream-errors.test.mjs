import assert from 'node:assert/strict'
import test from 'node:test'
import { isVisibleCoreFailureLine } from './assistant-stream-errors.mjs'

test('Core tool failures remain eligible for customer-visible rendering', () => {
  assert.equal(isVisibleCoreFailureLine("Tool 'planning_questionnaire' failed: options too large"), true)
  assert.equal(isVisibleCoreFailureLine('Working on the app'), false)
})
