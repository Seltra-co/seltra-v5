import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeEntities, humanErrorMessage, isToolCallRunning, plainFailureMessage, readableDiff, toolLabel } from './tool-presentation.mjs'

test('tool names and dyad tags get human labels', () => {
  assert.equal(toolLabel('read_file'), 'Read file')
  assert.equal(toolLabel('dyad-read'), 'Read file')
  assert.equal(toolLabel('dyad-search-replace'), 'Edited file')
  assert.equal(toolLabel('write_app_blueprint'), 'Wrote the app plan')
  assert.equal(toolLabel('some_new_tool'), 'Some new tool')
  assert.equal(toolLabel(''), 'Tool')
})

test('escaped SEARCH/REPLACE markup becomes a readable diff', () => {
  const raw = '&lt;&lt;&lt;&lt;&lt;&lt;&lt; SEARCH\n&lt;title&gt;dyad-generated-app&lt;/title&gt;\n=======\n&lt;title&gt;BeeJu Service&lt;/title&gt;\n&gt;&gt;&gt;&gt;&gt;&gt;&gt; REPLACE'
  assert.equal(readableDiff(raw), '- <title>dyad-generated-app</title>\n+ <title>BeeJu Service</title>')
  assert.equal(readableDiff('a &amp; b'), 'a & b')
  assert.equal(decodeEntities('&lt;div&gt;'), '<div>')
})

test('DyadError surfaces as a plain sentence without the class name', () => {
  assert.equal(
    humanErrorMessage({ error: 'DyadError: The initial app blueprint requires a successfully completed planning_questionnaire.\n    at execute (x.ts:1)' }),
    'The initial app blueprint requires a successfully completed planning_questionnaire.',
  )
  assert.equal(humanErrorMessage({ error: { message: 'TypeError: fetch failed' } }), 'fetch failed')
  assert.match(humanErrorMessage({}), /did not finish/)
})

test('an unfinished tool call stops spinning after a later run boundary', () => {
  // Regression for Step 2 run 10: write_app_blueprint stayed "running".
  const call = { started: true, event: { seq: 16 } }
  assert.equal(isToolCallRunning(call, [{ seq: 16, type: 'tool.started' }], true), true)
  assert.equal(isToolCallRunning(call, [{ seq: 16, type: 'tool.started' }, { seq: 18, type: 'run.waiting_for_user' }], true), false)
  assert.equal(isToolCallRunning(call, [{ seq: 16, type: 'tool.started' }], false), false)
  assert.equal(isToolCallRunning({ started: false, event: { seq: 3 } }, [], true), false)
})

test('a failed build never shows internal error text', () => {
  const raw = 'Error: AI_RetryError: Failed after 3 attempts. Last error: Seltra Backend could not be reached.'
  assert.equal(plainFailureMessage({ error: raw }), 'Seltra lost its connection for a moment, so the build stopped. Press Retry.')
  assert.match(plainFailureMessage({ error: 'AI_APICallError: Too Many Requests' }), /busy right now/)
  assert.match(plainFailureMessage({ error: 'AI_APICallError: Your Seltra account has insufficient credits', code: 'OUT_OF_CREDITS' }), /run out of credits/)
  assert.match(plainFailureMessage({ error: 'AI_APICallError: Payment Required 402' }), /run out of credits/)
  assert.equal(plainFailureMessage({ error: "TypeError: Cannot read properties of undefined" }), 'Something went wrong on our side. Press Retry.')
  // A sentence already written for the merchant is kept.
  const plain = 'The build stopped before any app code was written. Nothing was built, so please try again.'
  assert.equal(plainFailureMessage({ error: plain }), plain)
})

test('a gateway usage limit is called a usage limit, never a busy AI service', () => {
  const raw = 'Error: AI_RetryError: Failed after 3 attempts. Last error: Seltra workspace token budget exceeded (20,012,188 estimated input tokens used; daily limit 20,000,000). Try again after the workspace budget resets.'
  const message = plainFailureMessage({ error: raw })
  assert.match(message, /usage limit/)
  assert.doesNotMatch(message, /busy/i)
})
