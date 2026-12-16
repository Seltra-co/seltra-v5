import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adoptRestoredThread } from './restored-thread.ts'

const user = { role: 'user', content: 'Build a shea butter shop' }
const grid = { role: 'assistant', content: '<dyad-image-generation prompt="jar" state="finished">a.png</dyad-image-generation>' }
const reply = { role: 'assistant', content: 'The store is built.' }

test("Core's copy never removes the image grid from the saved conversation", () => {
  const saved = [user, grid, reply]
  assert.equal(adoptRestoredThread(saved, [user, reply]), saved)
})

test("Core's copy is used when it holds everything on screen", () => {
  const core = [user, { role: 'assistant', content: 'Working.\nThe store is built.' }]
  assert.equal(adoptRestoredThread([user, reply], core), core)
  assert.equal(adoptRestoredThread([], core), core)
})
