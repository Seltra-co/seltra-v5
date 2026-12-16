import assert from 'node:assert/strict'
import test from 'node:test'
import { storedReply, unshownReply } from './stored-reply.ts'

const summary = 'The shop is built and working. The phone number is a placeholder.'
const size = (value) => new TextEncoder().encode(value).byteLength

test('a long build reply keeps its steps and closing summary, not the reasoning or file bodies', () => {
  const reply = [
    `<think>${'planning '.repeat(3000)}</think>`,
    'Building your store now.',
    `<dyad-read path="src/App.tsx">${'const x = 1\n'.repeat(8000)}</dyad-read>`,
    `<dyad-write path="src/pages/Shop.tsx">${'export const y = 2\n'.repeat(3000)}</dyad-write>`,
    '<dyad-image-generation prompt="jar" state="finished" path="public/assets/a.jpg">public/assets/a.jpg</dyad-image-generation>',
    summary,
  ].join('\n')
  const saved = storedReply(reply)
  assert.ok(size(saved) <= 28_000)
  for (const kept of ['Building your store now.', 'path="src/App.tsx"', 'path="src/pages/Shop.tsx"', 'public/assets/a.jpg</dyad-image-generation>', summary]) assert.ok(saved.includes(kept), kept)
  assert.ok(!saved.includes('planning planning'))
  assert.equal((saved.match(/<dyad-read/g) ?? []).length, (saved.match(/<\/dyad-read>/g) ?? []).length)
})

test('a short reply is saved as it is', () => {
  assert.equal(storedReply(`Done.\n${summary}`), `Done.\n${summary}`)
})

test('a reply that is still too long drops the middle and keeps the closing summary', () => {
  const reply = `Start.\n${'A step happened here.\n'.repeat(4000)}${summary}`
  const saved = storedReply(reply)
  assert.ok(size(saved) <= 28_000)
  assert.ok(saved.startsWith('Start.'))
  assert.ok(saved.endsWith(summary))
})

test('reasoning that was never opened is not saved as prose', () => {
  const saved = storedReply(`private plan</think>${summary}`)
  assert.ok(!saved.includes('private plan'))
  assert.ok(saved.includes(summary))
})

test('what was said before a question is not saved a second time', () => {
  const before = 'A bakery in Kumasi.'
  assert.equal(unshownReply(`${before} Built.`, before.length, before), ' Built.')
  assert.equal(unshownReply('A new reply.', before.length, before), 'A new reply.')
})
