import assert from 'node:assert/strict'
import test from 'node:test'
import { projectBlueprintAssetManifest } from './blueprint-asset-manifest.mjs'

test('manifest excludes data URIs and reports missing photo slots', () => {
  const result = projectBlueprintAssetManifest([
    { slot: 'hero', path: 'public/assets/hero.webp', existsOnDisk: true },
    { slot: 'editorial', path: 'data:image/svg+xml,%3Csvg' },
  ], [{ slot: 'hero' }, { slot: 'editorial' }, { slot: 'products' }])
  assert.deepEqual(result.readyAssets.map((asset) => asset.slot), ['hero'])
  assert.deepEqual(result.missingSlots.map((slot) => slot.slot), ['editorial', 'products'])
})
