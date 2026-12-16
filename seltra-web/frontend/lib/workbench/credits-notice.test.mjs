import assert from 'node:assert/strict'
import test from 'node:test'
import { creditsNotice } from './credits-notice.ts'

const free = { used: 0, limit: 5, monthlyCap: 30, monthlyRemaining: 20, estimates: { edit: 0.5 } }

test('says nothing while there is plenty, including what a build has set aside', () => {
  assert.equal(creditsNotice({ ...free, balance: 5 }), null)
  assert.equal(creditsNotice({ ...free, balance: 0.7, held: 4.3 }), null)
  assert.equal(creditsNotice(null), null)
})

test('warns when low, and says used up when not even a small change fits', () => {
  assert.equal(creditsNotice({ ...free, balance: 1 }).kind, 'low')
  assert.equal(creditsNotice({ ...free, balance: 0.3 }).kind, 'empty')
})

test('a spent month is not promised a reset tomorrow', () => {
  assert.equal(creditsNotice({ ...free, balance: 0, monthlyRemaining: 0 }).monthSpent, true)
  assert.equal(creditsNotice({ ...free, balance: 0 }).monthSpent, false)
})
