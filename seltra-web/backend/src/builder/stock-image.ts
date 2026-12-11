type StockImage = {
  bytes: Buffer
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  provider: 'pexels' | 'pixabay' | 'unsplash' | 'seltra-ai'
  attribution: string
}

type Candidate = {
  provider: StockImage['provider']
  url?: string
  attribution?: string
  sourceUrl?: string
}

const MIN_STOCK_IMAGE_BYTES = 20 * 1024
const MAX_STOCK_IMAGE_BYTES = 2 * 1024 * 1024

function rasterMime(bytes: Buffer): StockImage['mimeType'] | undefined {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return undefined
}

function safeImageUrl(value: unknown, allowedHosts: RegExp): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && allowedHosts.test(url.hostname) ? url.toString() : undefined
  } catch {
    return undefined
  }
}

async function candidatesFor(query: string, fetcher: typeof fetch): Promise<{ candidates: Candidate[]; failures: string[] }> {
  const candidates: Candidate[] = []
  const failures: string[] = []
  const pexelsKey = process.env.PEXELS_API_KEY?.trim()
  const pixabayKey = process.env.PIXABAY_API_KEY?.trim()
  const unsplashKey = process.env.UNSPLASH_ACCESS_KEY?.trim()

  if (pexelsKey) {
    try {
      const response = await fetcher(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=1&orientation=square`, {
        headers: { Authorization: pexelsKey },
        signal: AbortSignal.timeout(8_000),
        redirect: 'error',
      })
      if (!response.ok) failures.push(`Pexels search returned HTTP ${response.status}.`)
      else {
        const body = await response.json() as { photos?: Array<{ src?: { large2x?: string; large?: string }; photographer?: string; photographer_url?: string }> }
        const photo = body.photos?.[0]
        const imageUrl = safeImageUrl(photo?.src?.large ?? photo?.src?.large2x, /^images\.pexels\.com$/i)
        if (imageUrl) candidates.push({
          provider: 'pexels',
          url: imageUrl,
          attribution: photo?.photographer ? `Photo by ${photo.photographer} on Pexels` : 'Pexels photo',
          sourceUrl: safeImageUrl(photo?.photographer_url, /^www\.pexels\.com$/i),
        })
        else failures.push('Pexels search returned no supported image.')
      }
    } catch (error) {
      failures.push(`Pexels search failed: ${error instanceof Error ? error.name : 'unknown error'}.`)
    }
  }

  if (pixabayKey) {
    try {
      const response = await fetcher(`https://pixabay.com/api/?key=${encodeURIComponent(pixabayKey)}&q=${encodeURIComponent(query)}&image_type=photo&safesearch=true&per_page=3`, {
        signal: AbortSignal.timeout(8_000),
        redirect: 'error',
      })
      if (!response.ok) failures.push(`Pixabay search returned HTTP ${response.status}.`)
      else {
        const body = await response.json() as { hits?: Array<{ largeImageURL?: string; webformatURL?: string; user?: string; pageURL?: string }> }
        const hit = body.hits?.[0]
        const imageUrl = safeImageUrl(hit?.largeImageURL ?? hit?.webformatURL, /^(?:cdn\.)?pixabay\.com$/i)
        if (imageUrl) candidates.push({
          provider: 'pixabay',
          url: imageUrl,
          attribution: hit?.user ? `Photo by ${hit.user} on Pixabay` : 'Pixabay photo',
          sourceUrl: safeImageUrl(hit?.pageURL, /^pixabay\.com$/i),
        })
        else failures.push('Pixabay search returned no supported image.')
      }
    } catch (error) {
      failures.push(`Pixabay search failed: ${error instanceof Error ? error.name : 'unknown error'}.`)
    }
  }

  if (unsplashKey) {
    try {
      const response = await fetcher(`https://api.unsplash.com/photos/random?query=${encodeURIComponent(query)}&orientation=squarish&content_filter=high`, {
        headers: { Authorization: `Client-ID ${unsplashKey}`, 'Accept-Version': 'v1' },
        signal: AbortSignal.timeout(8_000),
        redirect: 'error',
      })
      if (!response.ok) failures.push(`Unsplash search returned HTTP ${response.status}.`)
      else {
        const body = await response.json() as { urls?: { regular?: string; small?: string }; user?: { name?: string; links?: { html?: string } } }
        const imageUrl = safeImageUrl(body.urls?.regular ?? body.urls?.small, /^images\.unsplash\.com$/i)
        if (imageUrl) candidates.push({
          provider: 'unsplash',
          url: imageUrl,
          attribution: body.user?.name ? `Photo by ${body.user.name} on Unsplash` : 'Unsplash photo',
          sourceUrl: safeImageUrl(body.user?.links?.html, /^unsplash\.com$/i),
        })
        else failures.push('Unsplash search returned no supported image.')
      }
    } catch (error) {
      failures.push(`Unsplash search failed: ${error instanceof Error ? error.name : 'unknown error'}.`)
    }
  }

  return { candidates, failures }
}

/** Short keyword form of a long descriptive query. Stock providers return "no results" (404 for Unsplash) for full sentences. */
export function simplifyStockQuery(query: string): string {
  return query
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2)
    .slice(0, 4)
    .join(' ')
}

const GENERATED_IMAGE_MODEL = process.env.AI_MODEL_IMAGE_GEN?.trim() || '@cf/black-forest-labs/flux-1-schnell'
const GENERATED_IMAGE_SUFFIX = ' Photorealistic professional photograph, natural lighting, sharp focus. No text, no logos, no brand names, no watermarks. Every jar, bottle, tube and box is plain and completely blank: no label, no writing, no letters, no numbers, no symbols anywhere in the picture.'

const WORDING_CUE = /(?:with|and|featuring|bearing)?\s*(?:a|an|the)?\s*(?:white|cream|kraft|paper|matte|printed|minimal(?:ist)?|elegant|branded)?\s*\b(?:label|labels|labelled|labeled|sticker|tag|logo|logos|wordmark|lettering|typography|inscription|caption|brand name)\b[^,.;]*/gi
const WRITING_VERB = /\b(?:printed|embossed|engraved|stamped|written|handwritten)\b[^,.;]*/gi

/**
 * Image models draw garbled pseudo-text on anything described as a label, a brand or lettering. Remove those words from
 * the brief so the model is never invited to write, and keep the rest of the description intact.
 */
export function stripTextCues(brief: string): string {
  return brief
    .replace(WORDING_CUE, ' ')
    .replace(WRITING_VERB, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .trim()
}

/**
 * Generate the photo from the full image brief. Stock search only receives four keywords of the brief and returns
 * whatever matches them (other brands' packaging, unrelated scenes), so generation is tried first and stock is the
 * fallback. Uses the same Cloudflare account as the model gateway; returns undefined when it is not configured.
 */
export async function generateBriefImage(brief: string, fetcher: typeof fetch = fetch): Promise<StockImage | undefined> {
  const accountId = (process.env.IMAGE_GEN_ACCOUNT_ID || process.env.MODEL_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '').trim()
  const token = (process.env.IMAGE_GEN_API_TOKEN || process.env.MODEL_API_KEY || process.env.CLOUDFLARE_API_TOKEN || '').trim()
  if (!accountId || !token || process.env.IMAGE_GEN_DISABLED === 'true') return undefined
  const prompt = `${stripTextCues(brief.replace(/[\u0000-\u001f]/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 1500)}${GENERATED_IMAGE_SUFFIX}`
  try {
    const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${GENERATED_IMAGE_MODEL}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, steps: 6 }),
      signal: AbortSignal.timeout(60_000),
      redirect: 'error',
    })
    if (!response.ok) return undefined
    const body = await response.json() as { result?: { image?: string } }
    const encoded = body.result?.image
    if (!encoded) return undefined
    const bytes = Buffer.from(encoded, 'base64')
    const mimeType = rasterMime(bytes)
    if (!mimeType || bytes.length < MIN_STOCK_IMAGE_BYTES || bytes.length > MAX_STOCK_IMAGE_BYTES) return undefined
    return { bytes, mimeType, provider: 'seltra-ai', attribution: 'Generated by Seltra' }
  } catch {
    return undefined
  }
}

export async function sourceStockImage(query: string, fetcher: typeof fetch = fetch): Promise<StockImage> {
  const generated = await generateBriefImage(query, fetcher)
  if (generated) return generated
  const normalizedQuery = query.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)
  if (!normalizedQuery) throw new Error('A descriptive stock image query is required.')
  const simplified = simplifyStockQuery(normalizedQuery)
  const queries = simplified && simplified.toLowerCase() !== normalizedQuery.toLowerCase() ? [normalizedQuery, simplified] : [normalizedQuery]
  let lastError: unknown
  for (const candidateQuery of queries) {
    try {
      return await sourceStockImageForQuery(candidateQuery, fetcher)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

async function sourceStockImageForQuery(normalizedQuery: string, fetcher: typeof fetch): Promise<StockImage> {
  const { candidates, failures } = await candidatesFor(normalizedQuery, fetcher)
  for (const candidate of candidates) {
    try {
      if (!candidate.url) {
        failures.push(`${candidate.provider} returned no image URL.`)
        continue
      }
      const response = await fetcher(candidate.url, { signal: AbortSignal.timeout(12_000), redirect: 'error' })
      if (!response.ok) {
        failures.push(`${candidate.provider} image download returned HTTP ${response.status}.`)
        continue
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length < MIN_STOCK_IMAGE_BYTES || bytes.length > MAX_STOCK_IMAGE_BYTES) {
        failures.push(`${candidate.provider} image size was outside the supported range.`)
        continue
      }
      const mimeType = rasterMime(bytes)
      if (!mimeType) {
        failures.push(`${candidate.provider} returned a non-raster image.`)
        continue
      }
      return {
        bytes,
        mimeType,
        provider: candidate.provider,
        attribution: [candidate.attribution, candidate.sourceUrl].filter(Boolean).join(' — '),
      }
    } catch (error) {
      failures.push(`${candidate.provider} image download failed: ${error instanceof Error ? error.name : 'unknown error'}.`)
    }
  }

  const detail = failures.length ? failures.join(' ') : 'No stock image provider is configured.'
  throw new Error(`Stock image sourcing failed. ${detail}`)
}

export type PreviewPhoto = { url: string; thumbUrl: string; alt: string; credit: string; creditUrl?: string; color?: string }

const previewCache = new Map<string, { at: number; photos: PreviewPhoto[] }>()
const PREVIEW_CACHE_MS = 6 * 60 * 60 * 1000
const PREVIEW_CACHE_MAX = 300

/**
 * Real photographs for a design-direction preview: hotlinked Unsplash URLs (as Unsplash's guidelines require),
 * never downloaded or stored. Cached per query; an empty list when no key is set or the provider fails.
 */
export async function searchPreviewPhotos(query: string, count: number, fetcher: typeof fetch = fetch): Promise<PreviewPhoto[]> {
  const q = query.replace(/[^\p{L}\p{N} ,'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).toLowerCase()
  const n = Math.min(12, Math.max(1, Math.floor(count) || 6))
  const key = process.env.UNSPLASH_ACCESS_KEY?.trim()
  if (!q || !key) return []
  const cached = previewCache.get(q)
  if (cached && Date.now() - cached.at < PREVIEW_CACHE_MS && cached.photos.length >= n) return cached.photos.slice(0, n)
  try {
    // A narrow mood ("kente weaving loom close up") can find nothing; widen it word by word, keeping the subject.
    const words = q.split(' ')
    const attempts = [...new Set([q, words.slice(0, 3).join(' '), words.slice(0, 2).join(' '), words[0]])].filter(Boolean)
    const photos: PreviewPhoto[] = []
    const seen = new Set<string>()
    for (const attempt of attempts) {
      if (photos.length >= n) break
      const response = await fetcher(`https://api.unsplash.com/search/photos?query=${encodeURIComponent(attempt)}&per_page=12&content_filter=high`, {
        headers: { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' },
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) break
      const body = (await response.json()) as { results?: Array<{ urls?: Record<string, string>; alt_description?: string; description?: string; color?: string; user?: { name?: string; links?: { html?: string } } }> }
      for (const r of body.results ?? []) {
        const raw = safeImageUrl(r.urls?.raw, /^images\.unsplash\.com$/i)
        if (!raw || seen.has(raw)) continue
        seen.add(raw)
        const sized = (w: number) => { const u = new URL(raw); u.searchParams.set('w', String(w)); u.searchParams.set('q', '75'); u.searchParams.set('auto', 'format'); u.searchParams.set('fit', 'crop'); return u.toString() }
        const profile = safeImageUrl(r.user?.links?.html, /^unsplash\.com$/i)
        photos.push({
          url: sized(1400),
          thumbUrl: sized(600),
          alt: (r.alt_description || r.description || q).slice(0, 120),
          credit: `${(r.user?.name || 'Unsplash photographer').slice(0, 60)} on Unsplash`,
          ...(profile ? { creditUrl: profile } : {}),
          ...(typeof r.color === 'string' && /^#[0-9a-f]{6}$/i.test(r.color) ? { color: r.color } : {}),
        })
      }
    }
    if (photos.length) {
      if (previewCache.size >= PREVIEW_CACHE_MAX) previewCache.delete(previewCache.keys().next().value as string)
      previewCache.set(q, { at: Date.now(), photos })
    }
    return photos.slice(0, n)
  } catch {
    return []
  }
}
