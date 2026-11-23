import test from 'node:test'
import assert from 'node:assert/strict'
import { failureText } from './failure-text.mjs'

test('failureText reads each supported failure payload shape', () => {
  for (const key of ['message', 'error', 'reason', 'user_message']) {
    assert.equal(failureText({ [key]: ` ${key} detail ` }), `${key} detail`)
  }
  assert.equal(failureText({ message: '', error: 'specific error', reason: 'later' }), 'specific error')
  assert.equal(failureText(null), '')
})
