import test from 'node:test'
import assert from 'node:assert/strict'
import { creditsLeft, creditsUsed } from './credits-view.ts'

test('left is the server number, else balance plus what a running build has set aside', () => {
  assert.equal(creditsLeft({ used: 0.1, limit: 5, balance: 0.7, held: 0, left: 4.9 }), 4.9)
  assert.equal(creditsLeft({ used: 0.1, limit: 5, balance: 0.7, held: 4.2 }), 4.9)
  assert.equal(creditsLeft({ used: 1, limit: 5 }), 4)
  assert.equal(creditsLeft({ used: 9, limit: 5, balance: -1 }), 0)
})

test('used is settled spending and agrees with left once nothing is held', () => {
  const c = { used: 0.1, limit: 5, balance: 4.9, held: 0, left: 4.9 }
  assert.equal(creditsUsed(c), 0.1)
  assert.equal(Math.round((creditsUsed(c) + creditsLeft(c)) * 10) / 10, 5)
})
