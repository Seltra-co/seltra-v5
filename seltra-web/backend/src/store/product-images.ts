// Product photos for products that were created from a plan. The builder makes a photo per product and ships it inside
// the published app (for example /assets/product-photo-raw-shea-butter-250g.jpg), but nothing linked those files to the
// product records, so the dashboard's Products and Orders showed empty squares. This reads the published app's own image
// list and attaches the matching file to each product that has none. Merchant-added photos are never touched.

import { prisma } from '../db'

const IMAGE = /\/assets\/[A-Za-z0-9._-]+\.(?:jpe?g|png|webp)/g
const lastTried = new Map<string, number>()
const RETRY_MS = 10 * 60_000

export function slugOf(value: string): string {
  return value.toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

/** The photo file whose name matches a product, preferring "product-photo-<name>" over any other file that mentions it. */
export function matchProductImage(product: { name: string; slug?: string | null }, files: string[]): string | null {
  const keys = [...new Set([product.slug, slugOf(product.name)].filter((key): key is string => Boolean(key)))]
  let best: { file: string; score: number } | null = null
  for (const file of files) {
    const stem = file.replace(/^.*\//, '').replace(/\.[a-z0-9]+$/i, '').toLowerCase()
    for (const key of keys) {
      if (!stem.includes(key)) continue
      const score = (stem === `product-photo-${key}` ? 3 : stem.startsWith('product') ? 2 : 1) * 1000 - stem.length
      if (!best || score > best.score) best = { file, score }
    }
  }
  return best?.file ?? null
}

async function appImageFiles(baseUrl: string, fetchImpl: typeof fetch): Promise<string[]> {
  const root = baseUrl.replace(/\/+$/, '')
  const html = await fetchImpl(`${root}/`, { signal: AbortSignal.timeout(6000) }).then((r) => (r.ok ? r.text() : '')).catch(() => '')
  const scripts = [...html.matchAll(/src="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]).slice(0, 3)
  const files = new Set<string>(html.match(IMAGE) ?? [])
  for (const script of scripts) {
    const code = await fetchImpl(`${root}${script}`, { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.text() : '')).catch(() => '')
    for (const file of code.match(IMAGE) ?? []) files.add(file)
  }
  return [...files]
}

/** Attaches the published app's product photos to products that have none. Returns how many were linked. */
export async function linkPublishedProductImages(tenantId: string, baseUrl: string | null | undefined, options: { force?: boolean; fetchImpl?: typeof fetch } = {}): Promise<number> {
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) return 0
  const now = Date.now()
  if (!options.force && now - (lastTried.get(tenantId) ?? 0) < RETRY_MS) return 0
  lastTried.set(tenantId, now)
  const products = await prisma.product.findMany({ where: { tenantId, images: { none: {} } }, select: { id: true, name: true, slug: true }, take: 100 })
  if (!products.length) return 0
  const files = await appImageFiles(baseUrl, options.fetchImpl ?? fetch)
  if (!files.length) return 0
  let linked = 0
  for (const product of products) {
    const file = matchProductImage(product, files)
    if (!file) continue
    await prisma.productImage.create({ data: { productId: product.id, url: `${baseUrl.replace(/\/+$/, '')}${file}`, isPrimary: true, alt: product.name } })
    linked++
  }
  return linked
}
