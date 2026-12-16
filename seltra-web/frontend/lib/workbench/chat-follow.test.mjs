import assert from 'node:assert/strict'
import test from 'node:test'
import { followsStream } from './chat-follow.ts'

const at = (scrollTop) => ({ scrollTop, scrollHeight: 1000, clientHeight: 500 })

test('a small swipe up stops the chat pulling the merchant back down', () => {
  assert.equal(followsStream(true, 500, at(470)), false)
})

test('coming back down to the end follows again', () => {
  assert.equal(followsStream(false, 300, at(460)), true)
  assert.equal(followsStream(false, 200, at(250)), false)
})

test('content shrinking at the end is not the merchant scrolling up', () => {
  assert.equal(followsStream(true, 600, at(500)), true)
})
