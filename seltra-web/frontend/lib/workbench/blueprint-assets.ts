export type BlueprintVisualInput = { type: string; description: string; prompt: string }
export type BlueprintPhotoSlot = { slot: string; prompt: string }
export type BlueprintAssetContext = {
  appName?: string
  userPrompt?: string
  designDirection?: string
  primaryColor?: string
  questionnaireAnswers?: Array<{ question: string; answer: string }>
}
export type GeneratedBlueprintAsset = BlueprintPhotoSlot & { path?: string; existsOnDisk?: boolean; status: 'generated' | 'fallback' | 'skipped' | 'failed' }
export type BlueprintAssetSource = { provider: 'pexels' | 'pixabay' | 'unsplash'; attribution: string }
const MAX_IMAGE_PROMPT_LENGTH = 1_900
const IMAGE_GENERATION_TIMEOUT_MS = 60_000
const IMAGE_GENERATION_RETRIES = 2
const IMAGE_GENERATION_CONCURRENCY = 8

function isValidAssetReference(path: string) {
  return /^public\/assets\/[a-z0-9-]+\.(?:png|jpe?g|webp)$/i.test(path)
}

// Photo names must read as complete. A name cut mid-phrase ("...-station-over.jpg") was "finished" by the agent when it
// wrote its code ("...-over-earth.jpg"), which pointed the page at a file that did not exist.
const MAX_SLOT_LENGTH = 40
const DANGLING_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'on', 'in', 'at', 'to', 'with', 'for', 'from', 'by', 'over', 'under', 'above', 'near', 'into', 'its', 'their'])

function shortSlot(slug: string): string {
  if (slug.length <= MAX_SLOT_LENGTH) return slug
  const words = slug.slice(0, MAX_SLOT_LENGTH + 1).split('-').slice(0, -1)
  while (words.length > 1 && DANGLING_WORDS.has(words[words.length - 1])) words.pop()
  return words.join('-') || slug.slice(0, MAX_SLOT_LENGTH)
}

function semanticAssetSlot(visual: BlueprintVisualInput): string {
  const content = `${visual.type} ${visual.description} ${visual.prompt}`.toLowerCase()
  if (/\b(hero|banner|cover|landing)\b/.test(content)) return 'hero'
  if (/\b(best[\s-]?sellers?|featured|popular|trending)\b/.test(content)) return 'best-sellers'
  if (/\bwomen(?:'s)?\b/.test(content)) return 'women'
  if (/\bmen(?:'s)?\b/.test(content)) return 'men'
  if (/\baccessor(?:y|ies)\b/.test(content)) return 'accessories'
  return shortSlot(visual.description.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')) || 'photo'
}

export function composeImagePrompt(input: {
  slot: string
  visualBrief: string
  brand?: string
  palette?: string
  artDirection?: string
  aspect?: string
}): string {
  const aspect = input.aspect ?? (/^(?:hero|banner|cover)(?:-|$)/i.test(input.slot) ? '4:3' : /^(?:trust|testimonial|review)(?:-|$)/i.test(input.slot) ? '3:2' : '3:2')
  const suffix = `Compose for a ${aspect} aspect ratio. No text, lettering, logos, labels, or watermarks.`
  const budget = MAX_IMAGE_PROMPT_LENGTH - suffix.length - 1
  const pieces = [
    `Visual brief: ${input.visualBrief.trim()}`,
    input.palette?.trim() ? `Palette anchor: ${input.palette.trim()}.` : undefined,
    input.artDirection?.trim() ? `Art direction: ${input.artDirection.trim()}.` : undefined,
    input.brand?.trim() ? `Brand: ${input.brand.trim()}.` : undefined,
  ].filter((piece): piece is string => Boolean(piece))
  let remaining = budget
  const selected: string[] = []
  for (const piece of pieces) {
    if (remaining <= 0) break
    const kept = piece.slice(0, remaining)
    selected.push(kept)
    remaining -= kept.length + 1
  }
  return `${selected.join(' ')} ${suffix}`
}

function contextualImagePrompt(visual: BlueprintVisualInput, context: BlueprintAssetContext, slot: string): string {
  return composeImagePrompt({
    slot,
    visualBrief: visual.prompt.trim() || visual.description.trim(),
    brand: context.appName,
    palette: context.primaryColor,
    artDirection: context.designDirection,
  })
}

export function blueprintPhotoSlots(visuals: BlueprintVisualInput[], context: BlueprintAssetContext = {}): BlueprintPhotoSlot[] {
  const photos = visuals.filter((visual) => /photo|photograph|photography|editorial image|product image|hero image/i.test(`${visual.type} ${visual.description}`))
  const usedSlots = new Map<string, number>()
  return photos.map((visual) => {
    const baseSlot = semanticAssetSlot(visual)
    const duplicateIndex = (usedSlots.get(baseSlot) ?? 0) + 1
    usedSlots.set(baseSlot, duplicateIndex)
    const slot = duplicateIndex === 1 ? baseSlot : `${baseSlot}-${duplicateIndex}`
    const resolvedSlot = slot.slice(0, 64).replace(/-+$/g, '')
    return { slot: resolvedSlot, prompt: contextualImagePrompt(visual, context, resolvedSlot) }
  })
}

export function generatedAssetMarkup(prompt: string, path: string | undefined, status: 'pending' | 'finished' | 'failed'): string {
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const safePath = path ? ` path="${escape(path)}"` : ''
  return `<dyad-image-generation prompt="${escape(prompt)}" state="${status}"${safePath}>${escape(path ?? '')}</dyad-image-generation>`
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Image operation timed out.')), timeoutMs)
    work.then((value) => { clearTimeout(timer); resolve(value) }, (error) => { clearTimeout(timer); reject(error) })
  })
}

export function isRetryableGenerationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  const status = message.match(/\bHTTP\s+(\d{3})\b/i)?.[1]
  if (/\bcancelled\b|\bcanceled\b|RUN_STOPPED/i.test(message)) return false
  // Core reports a refusal by its code ("OUT_OF_CREDITS: …"), not "HTTP 402": asking again cannot succeed,
  // and every attempt re-sends the whole image job list to the browser.
  if (/\b(?:OUT_OF_CREDITS|CREDIT_IDENTITY_[A-Z_]+)\b/.test(message)) return false
  return !status || !/^(?:400|401|403|404|402)$/.test(status)
}

/** A rate limit needs real time to clear: wait seconds, not the quick retry of a dropped request. */
export function generationRetryDelayMs(error: unknown, attempt: number, baseMs: number): number {
  const message = error instanceof Error ? error.message : String(error)
  const rateLimited = /\bRATE_LIMITED\b|\bHTTP\s+429\b/i.test(message)
  return Math.max(baseMs, rateLimited ? 2_000 : 0) * (attempt + 1)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function generateBlueprintPhotoAssets<TGenerated, TFallback>(
  visuals: BlueprintVisualInput[],
  options: {
    context?: BlueprintAssetContext
    generate: (slot: BlueprintPhotoSlot) => Promise<TGenerated>
    saveGenerated: (slot: BlueprintPhotoSlot, generated: TGenerated) => Promise<string>
    fallback?: (slot: BlueprintPhotoSlot) => Promise<TFallback>
    saveFallback?: (slot: BlueprintPhotoSlot, fallback: TFallback) => Promise<string>
    fallbackSource?: (fallback: TFallback) => BlueprintAssetSource | undefined
    onTransition?: (slot: BlueprintPhotoSlot, state: 'generating' | 'generated' | 'fallback' | 'skipped' | 'failed', path?: string, error?: string, source?: BlueprintAssetSource) => void
    onFailure?: (slot: BlueprintPhotoSlot, stage: 'image_generation' | 'stock_sourcing' | 'stock_saving', error: string) => void
    timeoutMs?: number
    retries?: number
    retryDelayMs?: number
    concurrency?: number
  },
): Promise<GeneratedBlueprintAsset[]> {
  const slots = blueprintPhotoSlots(visuals, options.context)
  const timeoutMs = Math.min(options.timeoutMs ?? IMAGE_GENERATION_TIMEOUT_MS, IMAGE_GENERATION_TIMEOUT_MS)
  const retries = Math.max(0, Math.min(options.retries ?? IMAGE_GENERATION_RETRIES, 2))
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 250)
  const concurrency = Math.max(1, Math.min(options.concurrency ?? IMAGE_GENERATION_CONCURRENCY, IMAGE_GENERATION_CONCURRENCY))
  const results: GeneratedBlueprintAsset[] = new Array(slots.length)
  let nextSlot = 0

  const generateSlot = async (slot: BlueprintPhotoSlot): Promise<GeneratedBlueprintAsset> => {
    options.onTransition?.(slot, 'generating')
    let path: string | undefined
    let status: GeneratedBlueprintAsset['status'] = 'generated'
    let failureReason: unknown
    try {
      let generated: TGenerated | undefined
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          generated = await withTimeout(options.generate(slot), timeoutMs)
          break
        } catch (error) {
          failureReason = error
          if (attempt === retries || !isRetryableGenerationError(error)) throw error
          await delay(generationRetryDelayMs(error, attempt, retryDelayMs))
        }
      }
      if (generated === undefined) throw failureReason ?? new Error('Image generation returned no result.')
      path = await withTimeout(options.saveGenerated(slot, generated), timeoutMs)
      if (!isValidAssetReference(path)) throw new Error('Generated image did not resolve to a public raster asset.')
      // Report success too: without this the tile (and the run's asset.generated event) stayed "generating" forever.
      options.onTransition?.(slot, 'generated', path)
    } catch (error) {
      failureReason = error
      const generationError = error instanceof Error ? error.message : String(error)
      try {
        if (options.fallback && options.saveFallback) {
          const fallback = await withTimeout(options.fallback(slot), timeoutMs)
          path = await withTimeout(options.saveFallback(slot, fallback), timeoutMs)
          status = 'generated'
          options.onTransition?.(slot, status, path, undefined, options.fallbackSource?.(fallback))
        } else {
          throw new Error('Stock fallback is unavailable.')
        }
        if (!isValidAssetReference(path)) throw new Error('Fallback did not resolve to a supported image asset.')
      } catch (error) {
        const stockError = error instanceof Error ? error.message : String(error)
        const stage = path ? 'stock_saving' : 'stock_sourcing'
        path = undefined
        status = 'failed'
        failureReason = new Error(`${generationError} Stock fallback failed: ${stockError}`)
      }
    }
    const failureDetail = status === 'failed'
      ? failureReason instanceof Error ? failureReason.message : String(failureReason)
      : undefined
    if (status === 'failed') options.onTransition?.(slot, status, path, failureDetail)
    return { ...slot, path, ...(path && status !== 'failed' ? { existsOnDisk: true } : {}), status }
  }

  const worker = async () => {
    while (true) {
      const index = nextSlot++
      if (index >= slots.length) return
      results[index] = await generateSlot(slots[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, slots.length) }, () => worker()))
  return results
}

/**
 * Starts the build at once and generates the photos alongside it. The agent only needs each photo's file path, and the
 * path is known up front (public/assets/<slot>.jpg), so it no longer waits about a minute for every image to be made
 * and saved before it writes its first file. Photos finish long before the build reaches its browser check.
 * `mismatched` lists any slot that failed, or that was saved under a different name than the one the agent was given.
 */
export async function generateBlueprintPhotoAssetsParallel<TGenerated, TFallback, TResult>(
  visuals: BlueprintVisualInput[],
  options: Parameters<typeof generateBlueprintPhotoAssets<TGenerated, TFallback>>[1],
  startBuild: (expectedAssets: GeneratedBlueprintAsset[]) => Promise<TResult>,
  expectedPath: (slot: BlueprintPhotoSlot) => string = (slot) => `public/assets/${slot.slot}.jpg`,
): Promise<{ assets: GeneratedBlueprintAsset[]; result: TResult; mismatched: Array<{ slot: string; expectedPath: string; path?: string; status: GeneratedBlueprintAsset['status'] }> }> {
  const slots = blueprintPhotoSlots(visuals, options.context)
  const expectedAssets: GeneratedBlueprintAsset[] = slots.map((slot) => ({ ...slot, path: expectedPath(slot), existsOnDisk: true, status: 'generated' }))
  const generation = generateBlueprintPhotoAssets<TGenerated, TFallback>(visuals, options)
  generation.catch(() => undefined) // reported below; this only stops an unhandled rejection if the build start throws first
  const result = await startBuild(expectedAssets)
  const assets = await generation
  const mismatched = assets.flatMap((asset) => {
    const expected = expectedAssets.find((item) => item.slot === asset.slot)?.path ?? expectedPath(asset)
    return asset.status === 'failed' || asset.path !== expected ? [{ slot: asset.slot, expectedPath: expected, path: asset.path, status: asset.status }] : []
  })
  return { assets, result, mismatched }
}

export async function generateBlueprintPhotoAssetsThen<TGenerated, TFallback, TResult>(
  visuals: BlueprintVisualInput[],
  options: Parameters<typeof generateBlueprintPhotoAssets<TGenerated, TFallback>>[1],
  continueBuild: (assets: GeneratedBlueprintAsset[]) => Promise<TResult>,
): Promise<{ assets: GeneratedBlueprintAsset[]; result: TResult }> {
  const assets = await generateBlueprintPhotoAssets<TGenerated, TFallback>(visuals, options)
  const result = await continueBuild(assets)
  return { assets, result }
}
