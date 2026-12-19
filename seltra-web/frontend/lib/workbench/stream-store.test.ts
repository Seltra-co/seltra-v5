import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transitionWorkbench, getWorkbenchState } from './stream-store.ts'

const failed = { ...getWorkbenchState(), phase: 'error' as const, error: 'Seltra could not complete this request.' }

test('a failure left by an earlier run is cleared once a later run has finished', () => {
  const next = transitionWorkbench({ ...failed, layout: 'split' }, { type: 'recovered' })
  assert.equal(next.phase, 'planReady')
  assert.equal(next.error, '')
  assert.equal(transitionWorkbench({ ...failed, layout: 'live' }, { type: 'recovered' }).phase, 'ready')
})

test('recovering leaves a screen that is not showing an error alone', () => {
  const building = { ...getWorkbenchState(), phase: 'building' as const }
  assert.equal(transitionWorkbench(building, { type: 'recovered' }), building)
})
