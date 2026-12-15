import test, { beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { brandingCache, storeShowsBadge } from './worker.js'

const originalFetch = globalThis.fetch
let calls
beforeEach(() => { brandingCache.clear(); calls = [] })
afterEach(() => { globalThis.fetch = originalFetch })

const answer = (body, status = 200) => async (url) => { calls.push(String(url)); return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }) }

test('a free store shows the badge and a premium store does not', async () => {
  globalThis.fetch = answer({ badge: true })
  assert.equal(await storeShowsBadge({}, null, 'free-shop'), true)
  globalThis.fetch = answer({ badge: false })
  assert.equal(await storeShowsBadge({}, null, 'pro-shop'), false)
  assert.match(calls[0], /\/api\/v5\/storefront\/free-shop\/branding$/)
})

test('the answer is cached per store, so page loads do not each call the Backend', async () => {
  globalThis.fetch = answer({ badge: true })
  await storeShowsBadge({}, null, 'shop')
  await storeShowsBadge({}, null, 'shop')
  assert.equal(calls.length, 1)
})

test('when the Backend fails or answers oddly, no badge is shown', async () => {
  globalThis.fetch = async () => { throw new Error('down') }
  assert.equal(await storeShowsBadge({}, null, 'a'), false)
  globalThis.fetch = answer({ error: 'x' }, 500)
  assert.equal(await storeShowsBadge({}, null, 'b'), false)
  globalThis.fetch = answer({ badge: 'yes' })
  assert.equal(await storeShowsBadge({}, null, 'c'), false)
})

test('the Backend origin can be configured', async () => {
  globalThis.fetch = answer({ badge: true })
  await storeShowsBadge({ BRANDING_API_ORIGIN: 'https://api.example.test/' }, null, 'shop')
  assert.equal(calls[0], 'https://api.example.test/api/v5/storefront/shop/branding')
})
