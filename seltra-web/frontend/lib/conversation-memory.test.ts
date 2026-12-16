import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conversationStoreId, preferThread, rememberConversationStore, replyCanUndo, type ThreadMessage } from './conversation-memory.ts'
import { storedReply } from './workbench/stored-reply.ts'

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

test('a longer browser thread is kept when the saved copy has its reasoning and file bodies cut out', () => {
  const full = `<think>${'plan '.repeat(200)}</think>\n<dyad-write path="a.tsx">${'x'.repeat(2000)}</dyad-write>\nThe shop is built.`
  const local: ThreadMessage[] = [{ role: 'user', content: 'Build it' }, { role: 'assistant', content: full }, { role: 'user', content: 'Thanks' }]
  const saved: ThreadMessage[] = [{ role: 'user', content: 'Build it' }, { role: 'assistant', content: storedReply(full) }]
  assert.deepEqual(preferThread(local, saved), local)
})
