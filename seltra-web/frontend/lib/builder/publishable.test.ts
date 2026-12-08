import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasPublishableVersion } from './publishable.ts'

const none = { version: 0, runComplete: false, building: false, replies: [] as string[] }

test('a first build that wrote no code has nothing to publish', () => {
  assert.equal(hasPublishableVersion(none), false)
  assert.equal(hasPublishableVersion({ ...none, replies: ['<dyad-read path="src/App.tsx"></dyad-read> The build stopped.'] }), false)
})

test('a finished, published or partly written app can be published', () => {
  assert.equal(hasPublishableVersion({ ...none, version: 1 }), true)
  assert.equal(hasPublishableVersion({ ...none, publishedUrl: 'https://shop.example' }), true)
  assert.equal(hasPublishableVersion({ ...none, runComplete: true }), true)
  const wrote = ['<dyad-write path="src/pages/Index.tsx" description="Home">code</dyad-write>']
  assert.equal(hasPublishableVersion({ ...none, replies: wrote }), true)
  // Not while the first build is still writing.
  assert.equal(hasPublishableVersion({ ...none, replies: wrote, building: true }), false)
})
