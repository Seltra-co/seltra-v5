import assert from 'node:assert/strict'
import test from 'node:test'
import { renamedFor, shrinkImage, targetSize } from './image-resize.ts'

test('large images scale to the long side, small ones keep their size', () => {
  assert.deepEqual(targetSize(4000, 3000), { width: 2048, height: 1536, scale: 0.512 })
  assert.equal(targetSize(800, 600).scale, 1)
})

test('the name follows the real type', () => {
  assert.equal(renamedFor('photo.PNG', 'image/webp'), 'photo.webp')
  assert.equal(renamedFor('photo.jpeg', 'image/png'), 'photo.png')
})

test('anything that is not a resizable image passes through', async () => {
  const pdf = new File(['x'], 'brief.pdf', { type: 'application/pdf' })
  assert.equal(await shrinkImage(pdf), pdf)
})
