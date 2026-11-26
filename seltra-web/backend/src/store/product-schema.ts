// Canonical product contract (v4-compatible, additive). Pure validation shared by the merchant API, the agent
// catalog sync and the tests. Everything returned here is already normalized and safe to persist.
import { BadRequestException } from '@nestjs/common'

export const PRODUCT_STATUSES = ['draft', 'active', 'archived'] as const
export type ProductStatus = typeof PRODUCT_STATUSES[number]
export type ProductSource = 'ai_generated' | 'merchant' | 'imported' | 'synced'

/** Fields a merchant can hand-edit. Used to protect manual edits from later AI regeneration. */
export const TRACKED_FIELDS = ['name', 'description', 'price', 'compareAtPrice', 'currency', 'category', 'sku', 'quantity', 'trackInventory', 'status', 'seoTitle', 'seoDescription', 'tags', 'images', 'variants'] as const
export type TrackedField = typeof TRACKED_FIELDS[number]

export interface ProductImageInput { url: string; alt?: string | null; isPrimary?: boolean }
export interface ProductVariantInput { name: string; value: string; sku?: string | null; price?: string | null; quantity?: number | null }

export interface CleanProduct {
  name: string
  description: string | null
  price: string
  compareAtPrice: string | null
  currency: string
  category: string | null
  sku: string | null
  quantity: number | null
  trackInventory: boolean
  weightGrams: number | null
  status: ProductStatus
  seoTitle: string | null
  seoDescription: string | null
  tags: string[]
  images: ProductImageInput[]
  variants: ProductVariantInput[]
}

export type ProductInput = Record<string, unknown>

const MAX_PRICE = 10_000_000
const CURRENCY_RE = /^[A-Z]{3}$/

function fail(errors: Record<string, string>): never {
  throw new BadRequestException({ code: 'PRODUCT_VALIDATION_FAILED', message: Object.values(errors)[0] ?? 'Invalid product.', fields: errors })
}

export function slugify(value: string): string {
  const slug = value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return slug || 'product'
}

function money(value: unknown, field: string, errors: Record<string, string>, { nullable }: { nullable: boolean }): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === '') { if (nullable) return null; errors[field] = 'Enter a price.'; return undefined }
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,8}(\.\d{1,4})?$/.test(value.trim()) ? Number(value) : NaN
  if (!Number.isFinite(n) || n < 0 || n > MAX_PRICE) { errors[field] = 'Enter a valid amount (0 to 10,000,000).'; return undefined }
  return (Math.round(n * 100) / 100).toFixed(2)
}

function text(value: unknown, field: string, max: number, errors: Record<string, string>, { required = false }: { required?: boolean } = {}): string | null | undefined {
  if (value === undefined) return required ? (errors[field] = 'This field is required.', undefined) : undefined
  if (value === null) return required ? (errors[field] = 'This field is required.', undefined) : null
  if (typeof value !== 'string') { errors[field] = 'Must be text.'; return undefined }
  const trimmed = value.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  if (required && !trimmed) { errors[field] = 'This field is required.'; return undefined }
  if (trimmed.length > max) { errors[field] = `Must be ${max} characters or fewer.`; return undefined }
  return trimmed || null
}

function integer(value: unknown, field: string, max: number, errors: Record<string, string>): number | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  const n = typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > max) { errors[field] = `Enter a whole number between 0 and ${max.toLocaleString('en')}.`; return undefined }
  return n
}

export function safeImageUrl(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > 2000) return null
  try { const u = new URL(url); return u.protocol === 'https:' || (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname)) ? u.toString() : null } catch { return null }
}

/**
 * `partial` = PATCH semantics: only supplied keys are validated and returned.
 * Cross-field rules (compare-at > price) are checked against `existing` when only one side is supplied.
 */
export function validateProduct(input: ProductInput, opts: { partial: boolean; existing?: { price?: string | number | null; compareAtPrice?: string | number | null; trackInventory?: boolean; quantity?: number | null } }): Partial<CleanProduct> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail({ body: 'Send a JSON object.' })
  const errors: Record<string, string> = {}
  const out: Partial<CleanProduct> = {}
  const has = (key: string) => key in input && input[key] !== undefined

  const name = text(input.name, 'name', 200, errors, { required: !opts.partial || has('name') })
  if (name !== undefined && name !== null) out.name = name
  if (has('description')) out.description = text(input.description, 'description', 5000, errors) ?? null
  if (!opts.partial || has('price')) { const price = money(input.price, 'price', errors, { nullable: false }); if (price) out.price = price }
  if (has('compareAtPrice')) out.compareAtPrice = money(input.compareAtPrice, 'compareAtPrice', errors, { nullable: true }) ?? null
  if (has('currency')) {
    const currency = typeof input.currency === 'string' ? input.currency.trim().toUpperCase() : ''
    if (!CURRENCY_RE.test(currency)) errors.currency = 'Use a 3-letter currency code, e.g. GHS.'; else out.currency = currency
  }
  if (has('category')) out.category = text(input.category, 'category', 80, errors) ?? null
  if (has('sku')) {
    const sku = text(input.sku, 'sku', 64, errors)
    if (sku && !/^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(sku)) errors.sku = 'SKU may only contain letters, numbers and . _ - /'
    else out.sku = sku ?? null
  }
  if (has('quantity')) out.quantity = integer(input.quantity, 'quantity', 1_000_000, errors) ?? null
  if (has('weightGrams')) out.weightGrams = integer(input.weightGrams, 'weightGrams', 1_000_000, errors) ?? null
  if (has('trackInventory')) { if (typeof input.trackInventory !== 'boolean') errors.trackInventory = 'Must be true or false.'; else out.trackInventory = input.trackInventory }
  if (has('status')) { if (!PRODUCT_STATUSES.includes(input.status as ProductStatus)) errors.status = 'Status must be draft, active or archived.'; else out.status = input.status as ProductStatus }
  if (has('seoTitle')) out.seoTitle = text(input.seoTitle, 'seoTitle', 70, errors) ?? null
  if (has('seoDescription')) out.seoDescription = text(input.seoDescription, 'seoDescription', 160, errors) ?? null
  if (has('tags')) {
    if (!Array.isArray(input.tags) || input.tags.length > 20 || input.tags.some((t) => typeof t !== 'string' || t.length > 40)) errors.tags = 'Up to 20 tags of 40 characters.'
    else out.tags = [...new Set((input.tags as string[]).map((t) => t.trim()).filter(Boolean))]
  }
  if (has('images')) {
    const images = input.images
    if (!Array.isArray(images) || images.length > 10) errors.images = 'Up to 10 images.'
    else {
      const clean: ProductImageInput[] = []
      for (const [i, raw] of images.entries()) {
        const url = raw && typeof raw === 'object' ? safeImageUrl((raw as ProductImageInput).url) : null
        if (!url) { errors.images = `Image ${i + 1} needs a valid https URL.`; break }
        const alt = typeof (raw as ProductImageInput).alt === 'string' ? (raw as ProductImageInput).alt!.trim().slice(0, 200) : null
        clean.push({ url, alt: alt || null, isPrimary: Boolean((raw as ProductImageInput).isPrimary) })
      }
      if (!errors.images) {
        if (clean.length && !clean.some((i) => i.isPrimary)) clean[0].isPrimary = true
        let seenPrimary = false
        for (const i of clean) { if (i.isPrimary && seenPrimary) i.isPrimary = false; if (i.isPrimary) seenPrimary = true }
        out.images = clean
      }
    }
  }
  if (has('variants')) {
    const variants = input.variants
    if (!Array.isArray(variants) || variants.length > 100) errors.variants = 'Up to 100 variants.'
    else {
      const clean: ProductVariantInput[] = []
      const seen = new Set<string>()
      for (const [i, raw] of variants.entries()) {
        if (!raw || typeof raw !== 'object') { errors.variants = `Variant ${i + 1} is invalid.`; break }
        const v = raw as Record<string, unknown>
        const vErr: Record<string, string> = {}
        const vName = text(v.name, 'name', 60, vErr, { required: true })
        const vValue = text(v.value, 'value', 80, vErr, { required: true })
        if (Object.keys(vErr).length || !vName || !vValue) { errors.variants = `Variant ${i + 1} needs a name and a value.`; break }
        const key = `${vName.toLowerCase()}::${vValue.toLowerCase()}`
        if (seen.has(key)) { errors.variants = `Duplicate variant "${vName}: ${vValue}".`; break }
        seen.add(key)
        const vPrice = money(v.price, 'variantPrice', vErr, { nullable: true })
        const vQty = integer(v.quantity, 'variantQuantity', 1_000_000, vErr)
        const vSku = text(v.sku, 'variantSku', 64, vErr)
        if (Object.keys(vErr).length) { errors.variants = `Variant ${i + 1}: ${Object.values(vErr)[0]}`; break }
        clean.push({ name: vName, value: vValue, sku: vSku ?? null, price: vPrice ?? null, quantity: vQty ?? null })
      }
      if (!errors.variants) out.variants = clean
    }
  }

  const price = out.price ?? (opts.existing?.price != null ? Number(opts.existing.price).toFixed(2) : undefined)
  const compare = out.compareAtPrice !== undefined ? out.compareAtPrice : opts.existing?.compareAtPrice != null ? Number(opts.existing.compareAtPrice).toFixed(2) : null
  if (price && compare && Number(compare) <= Number(price) && (has('compareAtPrice') || has('price'))) errors.compareAtPrice = 'Compare-at price must be higher than the price.'
  const tracking = out.trackInventory ?? opts.existing?.trackInventory ?? false
  const quantity = out.quantity !== undefined ? out.quantity : opts.existing?.quantity ?? null
  if (tracking && quantity === null && (has('trackInventory') || has('quantity'))) errors.quantity = 'Enter the stock quantity when tracking inventory.'

  if (Object.keys(errors).length) fail(errors)
  return out
}
