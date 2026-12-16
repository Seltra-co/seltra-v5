import assert from 'node:assert/strict'
import test from 'node:test'
import { captureHeroAtDesktopWidth } from './hero-capture.ts'

function fakeBrowser() {
  const listeners = new Set()
  const posted = []
  const state = { removed: false }
  const frameWindow = { postMessage: (message, origin) => posted.push({ message, origin }) }
  const frame = {
    contentWindow: frameWindow, style: {}, setAttribute() {}, remove() { state.removed = true },
    addEventListener(_type, handler) { this.load = handler },
  }
  globalThis.document = { createElement: () => frame, body: { appendChild() {} } }
  globalThis.window = {
    setTimeout: (fn, ms) => { if (ms < 10_000) queueMicrotask(fn); return 1 }, clearTimeout() {},
    addEventListener: (_type, fn) => listeners.add(fn), removeEventListener: (_type, fn) => listeners.delete(fn),
  }
  const emit = (event) => [...listeners].forEach((fn) => fn(event))
  return { frame, frameWindow, posted, state, emit, listeners }
}

test('captures the hero in a desktop-width frame and only trusts that frame', async () => {
  const { frame, frameWindow, posted, state, emit, listeners } = fakeBrowser()
  const captured = []
  captureHeroAtDesktopWidth('https://preview.example.test/?token=t', (url) => captured.push(url))
  assert.match(frame.style.cssText, /width:960px;height:600px/)
  frame.load()
  await Promise.resolve()
  assert.equal(posted[0].origin, 'https://preview.example.test')
  const { requestId } = posted[0].message
  const reply = { type: 'dyad-screenshot-response', requestId, success: true, dataUrl: 'data:image/png;base64,AA' }
  emit({ source: {}, origin: 'https://preview.example.test', data: reply })
  emit({ source: frameWindow, origin: 'https://elsewhere.test', data: reply })
  assert.equal(captured.length, 0)
  emit({ source: frameWindow, origin: 'https://preview.example.test', data: reply })
  assert.deepEqual(captured, ['data:image/png;base64,AA'])
  assert.equal(state.removed, true)
  assert.equal(listeners.size, 0)
})
