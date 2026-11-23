import assert from 'node:assert/strict'
import test from 'node:test'
import {
  builderSessionError,
  connectionFailureMessage,
  isAccessDeniedError,
  isPermanentConnectionError,
} from './core-connection-errors.mjs'

test('a 404 builder session rejection keeps its status and is permanent', () => {
  // Regression: the session error used to be a plain Error without status, so
  // the reconnect loop retried "Workspace not found" forever.
  const error = builderSessionError('Workspace not found.', 404)
  assert.equal(error.status, 404)
  assert.equal(error.message, 'Workspace not found.')
  assert.equal(isPermanentConnectionError(error), true)
  assert.equal(isAccessDeniedError(error), false)
  assert.match(connectionFailureMessage(error), /could not find this project/)
})

test('a 403 builder session rejection is access-denied', () => {
  const error = builderSessionError('This workspace is not active.', 403)
  assert.equal(isAccessDeniedError(error), true)
  assert.equal(isPermanentConnectionError(error), false)
  assert.match(connectionFailureMessage(error), /no longer have access/)
})

test('a network failure without status stays retryable', () => {
  const error = builderSessionError('Network error')
  assert.equal(error.status, undefined)
  assert.equal(isPermanentConnectionError(error), false)
  assert.equal(isAccessDeniedError(error), false)
})

test('5xx statuses are retryable', () => {
  for (const status of [500, 502, 503, 504]) {
    const error = builderSessionError('upstream', status)
    assert.equal(isPermanentConnectionError(error), false)
    assert.equal(isAccessDeniedError(error), false)
  }
})

test('permanent Core codes are recognised case-insensitively', () => {
  assert.equal(isPermanentConnectionError({ code: 'workspace_destroyed' }), true)
  assert.equal(isAccessDeniedError({ code: 'auth_required' }), true)
  assert.equal(isPermanentConnectionError(null), false)
})

test('an empty message falls back to a default', () => {
  assert.equal(builderSessionError('', 404).message, 'Could not connect to Seltra Core.')
})
