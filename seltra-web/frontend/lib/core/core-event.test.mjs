import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createCoreFrameRingBuffer,
  isKnownCoreChannel,
  parseCoreEventFrame,
  projectCoreEvent,
  planUpdateText,
  withPlanText,
} from './core-event.mjs'
import { isSilentCoreChannel } from './core-silent-channels.mjs'

test('unknown Core channels are represented as collapsed generic event items', () => {
  const channel = 'agent-tool:future-event'
  assert.equal(isKnownCoreChannel(channel), false)
  assert.deepEqual(projectCoreEvent(channel, { status: 'complete' }), {
    title: 'Core event · agent-tool:future-event',
    payload: '{"status":"complete"}',
  })
})

test('known channels are not classified as generic events', () => {
  assert.equal(isKnownCoreChannel('chat:response:chunk'), true)
})

test('channel-less frames are represented as visible generic events', () => {
  assert.deepEqual(projectCoreEvent(null, { type: 'delta' }), {
    title: 'Core event · frame without a channel',
    payload: '{"type":"delta"}',
  })
})

test('valid JSON frames without an object envelope remain channel-less events', () => {
  assert.deepEqual(parseCoreEventFrame('{"type":"delta"}'), {
    channel: undefined,
    payload: { type: 'delta' },
  })
  assert.deepEqual(parseCoreEventFrame('null'), {
    channel: undefined,
    payload: null,
  })
})

test('Run 7 channel, chunk, and approval frames retain renderable payloads', () => {
  const rawFrames = [
    JSON.stringify({ channel: 'window:query-invalidations', payload: { query: 'apps' } }),
    JSON.stringify({ channel: 'chat:stream:start', payload: { chatId: 1 } }),
    JSON.stringify({ delta: 'Planning your app' }),
    JSON.stringify({
      channel: 'user-input:requested',
      payload: {
        kind: 'agent-consent',
        requestId: 'consent-1',
        chatId: 1,
        toolName: 'planning_questionnaire',
      },
    }),
  ]
  const frames = rawFrames.map(parseCoreEventFrame)
  const generic = frames
    .filter((frame) => !isKnownCoreChannel(frame.channel ?? null) && !isSilentCoreChannel(frame.channel ?? null, frame.payload))
    .map((frame) => projectCoreEvent(frame.channel ?? null, frame.payload))

  assert.deepEqual(generic.map((event) => event.title), [
    'Core event · frame without a channel',
  ])
  assert.deepEqual(frames[3], {
    channel: 'user-input:requested',
    payload: {
      kind: 'agent-consent',
      requestId: 'consent-1',
      chatId: 1,
      toolName: 'planning_questionnaire',
    },
  })
})

test('Core frame diagnostics retain the most recent 50 records with 100-char previews', () => {
  const diagnostics = createCoreFrameRingBuffer()
  for (let index = 0; index < 51; index++) {
    diagnostics.push(
      `${index}: ${'x'.repeat(120)}`,
      index === 50 ? undefined : 'agent-tool:file-written',
      `2026-01-01T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
    )
  }

  const frames = diagnostics.snapshot()
  assert.equal(frames.length, 50)
  assert.equal(frames[0].preview.startsWith('1:'), true)
  assert.equal(frames[0].preview.length, 100)
  assert.equal(frames[0].channel, 'agent-tool:file-written')
  assert.equal(frames.at(-1).channel, null)
  assert.equal(frames.at(-1).preview.length, 100)
  assert.equal(frames.at(-1).bytes, new TextEncoder().encode(`${50}: ${'x'.repeat(120)}`).byteLength)
})

test('chat chunk diagnostics omit previews', () => {
  const diagnostics = createCoreFrameRingBuffer()
  diagnostics.push('{"channel":"chat:response:chunk","payload":"private text"}', 'chat:response:chunk')
  assert.deepEqual(diagnostics.snapshot()[0], {
    channel: 'chat:response:chunk',
    bytes: new TextEncoder().encode('{"channel":"chat:response:chunk","payload":"private text"}').byteLength,
    timestamp: diagnostics.snapshot()[0].timestamp,
  })
})

test('a Plan-mode plan becomes the reply text, once', () => {
  const text = planUpdateText({ chatId: 1, title: 'Aseda Shea', summary: 'Handmade skincare with MoMo checkout.', plan: '### Overview\nA small shop.' })
  assert.equal(text, '## Aseda Shea\n\nHandmade skincare with MoMo checkout.\n\n### Overview\nA small shop.')
  assert.equal(planUpdateText({ title: 'x' }), '')
  assert.equal(planUpdateText(null), '')
  assert.equal(planUpdateText({ title: 'Aseda Shea', plan: '# Aseda Shea\nBody' }), '# Aseda Shea\nBody')
  assert.equal(withPlanText("I'll put a plan together.", text), `I'll put a plan together.\n\n${text}`)
  assert.equal(withPlanText(withPlanText('Intro', text), text), `Intro\n\n${text}`)
  assert.equal(withPlanText('', text), text)
  assert.equal(isKnownCoreChannel('plan:update'), true)
})
