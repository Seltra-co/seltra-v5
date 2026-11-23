const RASTER = /^public\/assets\/[a-z0-9][a-z0-9-]*\.(?:png|jpe?g|webp)$/i

/**
 * Only includes assets whose Core result says it wrote a public raster and
 * whose caller-provided existence check confirms that file is on disk.
 * `exists` is async so the same projection can be tested without app I/O.
 */
export function projectBlueprintAssetManifest(generatedAssets, photoSlots, exists = (_path, _slot, asset) => asset.existsOnDisk === true) {
  const readyAssets = generatedAssets.filter((asset) =>
    typeof asset?.path === 'string' && RASTER.test(asset.path) && !asset.path.startsWith('data:') && exists(asset.path, asset.slot, asset),
  )
  const missingSlots = photoSlots
    .filter((slot) => !readyAssets.some((asset) => asset.slot === slot.slot))
    .map((slot) => ({ ...slot, reason: 'No verified raster file exists under public/assets/.' }))
  return { readyAssets, missingSlots }
}
