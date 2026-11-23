export type BlueprintAssetManifestItem = { slot: string; path?: string; prompt?: string; existsOnDisk?: boolean }
export declare function projectBlueprintAssetManifest<T extends BlueprintAssetManifestItem, S extends { slot: string }>(
  generatedAssets: T[],
  photoSlots: S[],
  exists?: (path: string, slot: string, asset: T) => boolean,
): { readyAssets: T[]; missingSlots: Array<S & { reason: string }> }
