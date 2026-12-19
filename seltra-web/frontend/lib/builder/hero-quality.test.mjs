import assert from 'node:assert/strict'
import test from 'node:test'
import { dominantShare, heroCaptureNeeded, isBlankShare } from './hero-quality.ts'

const WIDTH = 96
const HEIGHT = 60
function page(paint) {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4)
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const [r, g, b] = paint(x, y)
    data.set([r, g, b, 255], (y * WIDTH + x) * 4)
  }
  return data
}

test('the empty starter page (a flat grey page with one small line of words) is blank', () => {
  const starter = page((x, y) => (y >= 27 && y <= 30 && x >= 30 && x <= 62 ? [20, 24, 40] : [243, 244, 246]))
  assert.equal(isBlankShare(dominantShare(starter)), true)
  assert.equal(isBlankShare(dominantShare(page(() => [255, 255, 255]))), true)
})

test('a real page with a picture and a headline is not blank', () => {
  const real = page((x, y) => (y < 30 ? [34, 80, 60] : x > 50 && y > 35 ? [200, 120, 40] : y > 20 ? [20, 24, 40] : [250, 250, 250]))
  assert.equal(isBlankShare(dominantShare(real)), false)
  const sparse = page((x, y) => (x > 10 && x < 60 && y > 15 && y < 40 ? [30, 30, 30] : [255, 255, 255]))
  assert.equal(isBlankShare(dominantShare(sparse)), false)
})

test('the picture is taken when there is none, after a build, or when it is older than the app', () => {
  const base = { hasSnapshot: true, appVersion: 1, builtThisSession: false }
  assert.equal(heroCaptureNeeded({ ...base, hasSnapshot: false }), true)
  assert.equal(heroCaptureNeeded({ ...base, builtThisSession: true }), true)
  assert.equal(heroCaptureNeeded({ ...base, snapshotUpdatedAt: '2026-12-18T19:32:20Z', appUpdatedAt: '2026-12-19T16:57:55Z' }), true)
  assert.equal(heroCaptureNeeded({ ...base, snapshotUpdatedAt: '2026-12-19T16:55:00Z', appUpdatedAt: '2026-12-19T16:57:55Z' }), false)
  assert.equal(heroCaptureNeeded({ ...base, snapshotUpdatedAt: '2026-12-19T16:55:00Z' }), false)
  assert.equal(heroCaptureNeeded({ ...base, appVersion: 0, snapshotUpdatedAt: '2026-12-18T19:32:20Z', appUpdatedAt: '2026-12-19T16:57:55Z' }), false)
})
