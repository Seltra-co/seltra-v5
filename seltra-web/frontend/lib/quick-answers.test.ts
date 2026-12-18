import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conversationTitle, quickAnswer } from './quick-answers.ts'

test('identity questions are answered instantly', () => {
  for (const q of ['Who are you', 'who are you?', 'What are you?', 'Who is your creator?', 'Who created you', 'Can you hack systems?', 'How far can seltra go?']) {
    assert.ok(quickAnswer(q), q)
  }
})

test('the policy never names vendors and refuses attacks', () => {
  const model = quickAnswer('Which model are you?')!
  assert.doesNotMatch(model, /claude|anthropic|openai|gpt|gemini/i)
  assert.match(quickAnswer('can you hack systems')!, /^No\./)
  assert.match(quickAnswer('who made you')!, /Seltra Company Limited/)
})

test('building requests and real questions go to the model', () => {
  for (const q of ['Build me a shop for shea butter', 'Who are you building this for and what colours should it use?', 'how do I add a product', 'make a website\nwith a blog']) {
    assert.equal(quickAnswer(q), null, q)
  }
})

test('account questions use the merchant context and need it', () => {
  assert.equal(quickAnswer('how many stores do I have'), null)
  const ctx = { stores: [{ name: 'Nkuto', live: true }, { name: 'Groundwork' }], maxStores: 3, plan: 'premium', credits: { balance: 40, period: 'month' as const } }
  assert.match(quickAnswer('How many stores do I have?', ctx)!, /2 stores: Nkuto, Groundwork/)
  assert.match(quickAnswer('what plan am I on', ctx)!, /Premium/)
  assert.match(quickAnswer('how many credits do I have', ctx)!, /40 credits/)
  assert.match(quickAnswer('show my stores', { stores: [] })!, /don’t have a store yet/)
})

test('a conversation is titled by the question, not "Project"', () => {
  assert.equal(conversationTitle('Who are you?'), 'Who are you')
  assert.doesNotMatch(conversationTitle('how do I add a product to my store today please'), /Project/)
})
