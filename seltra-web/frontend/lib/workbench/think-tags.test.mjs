import assert from 'node:assert/strict'
import test from 'node:test'
import { closeOrphanThinks } from './think-tags.ts'

test('reasoning closed without being opened is wrapped as a thought', () => {
  assert.equal(closeOrphanThinks('let me plan</think>Done.'), '<think>let me plan</think>Done.')
  assert.equal(closeOrphanThinks('<think>a</think>Done.'), '<think>a</think>Done.')
})
