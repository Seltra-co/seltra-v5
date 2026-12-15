import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anotherTarget, directionsAllowed, explainDirectionsError, shouldAutoPropose, visibleDirections, type BriefLike, directionRequest } from './directions-flow.ts'
import type { DesignDirection } from './direction-preview.ts'

const d = (id: string, superseded = false) => ({ id, version: 1, name: id, superseded }) as unknown as DesignDirection
const brief = (directions: DesignDirection[], selectedDirectionId?: string): BriefLike => ({ version: 3, directions, ...(selectedDirectionId ? { selectedDirectionId } : {}) })

test('shows the two current directions, never replaced ones', () => {
  assert.deepEqual(visibleDirections(brief([d('a', true), d('b'), d('c')])).map((x) => x.id), ['b', 'c'])
  assert.deepEqual(visibleDirections(null), [])
})

test('existing apps get directions only after "Rethink the design"', () => {
  assert.equal(directionsAllowed({ isNewApp: false, rethinkRequested: false, brief: brief([]) }), false)
  assert.equal(directionsAllowed({ isNewApp: false, rethinkRequested: true, brief: brief([]) }), true)
  assert.equal(directionsAllowed({ isNewApp: true, rethinkRequested: false, brief: null }), true)
  // Directions already on the plan stay visible.
  assert.equal(directionsAllowed({ isNewApp: false, rethinkRequested: false, brief: brief([d('a'), d('b')]) }), true)
})

test('"Show me another" replaces the one not chosen, and needs a choice', () => {
  assert.equal(anotherTarget(brief([d('a'), d('b')])), undefined)
  assert.equal(anotherTarget(brief([d('a'), d('b')], 'a'))?.id, 'b')
})

test('auto-proposes once, only for a new app with an idea and no directions', () => {
  assert.equal(shouldAutoPropose({ isNewApp: true, request: 'A bakery', brief: null, alreadyTried: false }), true)
  assert.equal(shouldAutoPropose({ isNewApp: true, request: 'A bakery', brief: null, alreadyTried: true }), false)
  assert.equal(shouldAutoPropose({ isNewApp: false, request: 'A bakery', brief: null, alreadyTried: false }), false)
  assert.equal(shouldAutoPropose({ isNewApp: true, request: ' ', brief: null, alreadyTried: false }), false)
  assert.equal(shouldAutoPropose({ isNewApp: true, request: 'A bakery', brief: brief([d('a'), d('b')]), alreadyTried: false }), false)
})

test('a stale plan reloads; credit and similarity failures explain themselves', () => {
  const err = (code?: string, status?: number) => Object.assign(new Error('x'), { code, status })
  assert.equal(explainDirectionsError(err('BRIEF_CONFLICT', 409)).reload, true)
  assert.match(explainDirectionsError(err('CREDIT_LIMIT', 402)).message, /credits/)
  assert.match(explainDirectionsError(err('DIRECTIONS_TOO_SIMILAR', 422)).message, /different/)
})

test('directions are drawn for the whole idea, not only the latest follow-up', () => {
  const request = directionRequest(['A shop in Accra selling shea butter skincare', 'The shop is called Nkuto Naturals.', 'Add a gift set product to the plan.'])
  assert.equal(request, 'A shop in Accra selling shea butter skincare\nThe shop is called Nkuto Naturals.\nAdd a gift set product to the plan.')
  assert.equal(directionRequest(['Idea', 'Idea', '  ']), 'Idea')
  assert.equal(directionRequest([]), '')
  const capped = directionRequest(['Original idea', 'x'.repeat(50), 'newest'], 25)
  assert.ok(capped.startsWith('Original idea') && capped.endsWith('newest') && !capped.includes('xxxx'))
})

test('a missing brief is not an error, and raw server text never reaches the merchant', async () => {
  const { isMissingBrief } = await import('./directions-flow.ts')
  const e = (message: string, status?: number, code?: string) => Object.assign(new Error(message), { status, code })
  assert.equal(isMissingBrief(e('Not found.')), true)
  assert.equal(isMissingBrief(e('x', 404)), true)
  assert.equal(isMissingBrief(e('boom', 500)), false)
  assert.equal(explainDirectionsError(e('ECONNRESET at socket.js:12', 500)).message, 'Something went wrong. Try again.')
})
