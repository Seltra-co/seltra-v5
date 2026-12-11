import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conversationStoreId, preferThread, rememberConversationStore, replyCanUndo, type ThreadMessage } from './conversation-memory'

function memory() {
  const map = new Map<string, string>()
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value) } }
}

test('the database names the store first, then this browser remembers it', () => {
  const local = memory()
  assert.equal(conversationStoreId({ id: 'c1' }, local), undefined)
  rememberConversationStore('c1', 'store-a', local)
  assert.equal(conversationStoreId({ id: 'c1' }, local), 'store-a')
  assert.equal(conversationStoreId({ id: 'c1', store_id: 'store-b' }, local), 'store-b')
})

test('the database copy wins unless the browser carries the same thread further', () => {
  const user: ThreadMessage = { role: 'user', content: 'A shea butter shop' }
  const plan: ThreadMessage = { role: 'assistant', content: '## Nkuto Naturals plan' }
  const followUp: ThreadMessage = { role: 'user', content: 'Add a gift set' }
  assert.deepEqual(preferThread([user], [user, plan]), [user, plan])
  assert.deepEqual(preferThread([user, plan, followUp], [user, plan]), [user, plan, followUp])
  assert.deepEqual(preferThread([{ role: 'user', content: 'another shop' }, plan, followUp], [user, plan]), [user, plan])
  assert.deepEqual(preferThread([user], []), [user])
  assert.deepEqual(preferThread(null, [user]), [user])
})

test('only a Build reply offers undo', () => {
  assert.equal(replyCanUndo('plan', 'build'), false)
  assert.equal(replyCanUndo('chat', undefined), false)
  assert.equal(replyCanUndo('build', 'plan'), true)
  assert.equal(replyCanUndo(undefined, 'build'), true)
  assert.equal(replyCanUndo(undefined, 'plan'), false)
  assert.equal(replyCanUndo(undefined, undefined), false)
})
