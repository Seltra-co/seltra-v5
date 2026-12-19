// The product form's working copy and how it becomes what the server expects. Kept free of React so the rules (options and
// their values, photos, search text) can be tested on their own. The same draft is used to add and to edit a product, so
// the two forms can never drift apart.

export type DraftImage = { url: string; alt?: string | null; isPrimary: boolean }
export type DraftVariant = { name: string; value: string; sku?: string | null; price?: string | null; quantity?: number | null }
export type ProductStatusValue = 'active' | 'draft' | 'archived'

export type ProductDraft = {
  name: string
  price: string
  compareAtPrice: string
  category: string
  description: string
  sku: string
  status: ProductStatusValue
  trackInventory: boolean
  quantity: string
  images: DraftImage[]
  hasVariants: boolean
  variants: DraftVariant[]
  /** False: Seltra writes the search title and description. True: the merchant's own words are used. */
  seoCustom: boolean
  seoTitle: string
  seoDescription: string
}

export const MAX_IMAGES = 10
export const MAX_OPTIONS = 3
export const MAX_VALUES_PER_OPTION = 30
export const MAX_VARIANTS = 100
export const SEO_TITLE_LIMIT = 70
export const SEO_DESCRIPTION_LIMIT = 160

export const emptyDraft = (): ProductDraft => ({
  name: '', price: '', compareAtPrice: '', category: '', description: '', sku: '', status: 'active', trackInventory: false, quantity: '',
  images: [], hasVariants: false, variants: [], seoCustom: false, seoTitle: '', seoDescription: '',
})

type ProductLike = {
  name: string
  description?: string | null
  price: string | number
  category?: string | null
  sku?: string | null
  compareAtPrice?: string | number | null
  status?: string | null
  trackInventory?: boolean
  quantity?: number | null
  images?: Array<{ url: string; alt?: string | null; isPrimary?: boolean }>
  variants?: Array<{ name: string; value: string; sku?: string | null; price?: string | number | null; quantity?: number | null }>
  seoTitle?: string | null
  seoDescription?: string | null
  seoCustom?: boolean
}

export function draftFromProduct(product: ProductLike): ProductDraft {
  const images = (product.images ?? []).map((image) => ({ url: image.url, alt: image.alt ?? null, isPrimary: Boolean(image.isPrimary) }))
  if (images.length && !images.some((image) => image.isPrimary)) images[0].isPrimary = true
  const variants = (product.variants ?? []).map((variant) => ({
    name: variant.name, value: variant.value, sku: variant.sku ?? null,
    price: variant.price == null ? null : String(variant.price), quantity: variant.quantity ?? null,
  }))
  return {
    name: product.name,
    price: String(product.price ?? ''),
    compareAtPrice: product.compareAtPrice == null ? '' : String(product.compareAtPrice),
    category: product.category ?? '',
    description: product.description ?? '',
    sku: product.sku ?? '',
    status: product.status === 'draft' || product.status === 'archived' ? product.status : 'active',
    trackInventory: Boolean(product.trackInventory),
    quantity: product.quantity == null ? '' : String(product.quantity),
    images,
    hasVariants: variants.length > 0,
    variants,
    seoCustom: Boolean(product.seoCustom),
    seoTitle: product.seoCustom ? product.seoTitle ?? '' : '',
    seoDescription: product.seoCustom ? product.seoDescription ?? '' : '',
  }
}

const clean = (value: string) => value.trim().replace(/\s+/g, ' ')
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

// ── Options and values. A variant row is one value of one option ("Size" / "42"); rows keep their own sku, price and stock.

export type OptionGroup = { name: string; values: string[] }

export function optionGroups(variants: DraftVariant[]): OptionGroup[] {
  const groups: OptionGroup[] = []
  for (const variant of variants) {
    const group = groups.find((item) => same(item.name, variant.name))
    if (group) group.values.push(variant.value)
    else groups.push({ name: variant.name, values: [variant.value] })
  }
  return groups
}

/** Adds one value to an option, creating the option if needed. Duplicates and blanks are ignored. */
export function addVariantValue(variants: DraftVariant[], optionName: string, rawValue: string): DraftVariant[] {
  const name = clean(optionName)
  const value = clean(rawValue)
  if (!name || !value || variants.length >= MAX_VARIANTS) return variants
  const existing = variants.filter((variant) => same(variant.name, name))
  if (existing.some((variant) => same(variant.value, value)) || existing.length >= MAX_VALUES_PER_OPTION) return variants
  // Placed after the option's other values, so the option stays together.
  const lastOfOption = variants.reduce((index, variant, i) => (same(variant.name, name) ? i : index), -1)
  const row: DraftVariant = { name: existing[0]?.name ?? name, value }
  if (lastOfOption === -1) return [...variants, row]
  return [...variants.slice(0, lastOfOption + 1), row, ...variants.slice(lastOfOption + 1)]
}

/** "S, M, L" or one per line: several values at once. */
export function addVariantValues(variants: DraftVariant[], optionName: string, raw: string): DraftVariant[] {
  return raw.split(/[,\n;]+/).reduce((current, piece) => addVariantValue(current, optionName, piece), variants)
}

export function removeVariantValue(variants: DraftVariant[], optionName: string, value: string): DraftVariant[] {
  return variants.filter((variant) => !(same(variant.name, optionName) && same(variant.value, value)))
}

export function removeOption(variants: DraftVariant[], optionName: string): DraftVariant[] {
  return variants.filter((variant) => !same(variant.name, optionName))
}

export function renameOption(variants: DraftVariant[], from: string, to: string): DraftVariant[] {
  const name = clean(to)
  if (!name) return variants
  return variants.map((variant) => (same(variant.name, from) ? { ...variant, name } : variant))
}

// ── Photos. The first one marked main is the one shoppers see first.

export function addImage(images: DraftImage[], url: string): DraftImage[] {
  if (!url || images.length >= MAX_IMAGES || images.some((image) => image.url === url)) return images
  return [...images, { url, alt: null, isPrimary: images.length === 0 }]
}

export function removeImage(images: DraftImage[], index: number): DraftImage[] {
  const next = images.filter((_, i) => i !== index)
  if (next.length && !next.some((image) => image.isPrimary)) next[0] = { ...next[0], isPrimary: true }
  return next
}

export function makeMainImage(images: DraftImage[], index: number): DraftImage[] {
  if (!images[index]) return images
  const chosen = { ...images[index], isPrimary: true }
  return [chosen, ...images.filter((_, i) => i !== index).map((image) => ({ ...image, isPrimary: false }))]
}

export function isImageLink(value: string): boolean {
  try { const url = new URL(value.trim()); return url.protocol === 'https:' } catch { return false }
}

// ── Checking and sending

/** The first thing wrong with the draft, in the merchant's words, or null. The server checks again. */
export function draftProblem(draft: ProductDraft): string | null {
  if (!draft.name.trim()) return 'Give the product a name.'
  if (draft.price.trim() === '' || !(Number(draft.price) >= 0) || !Number.isFinite(Number(draft.price))) return 'Enter the price.'
  if (draft.compareAtPrice.trim() !== '' && !(Number(draft.compareAtPrice) > Number(draft.price))) return 'The compare-at price must be higher than the price.'
  if (draft.trackInventory && (draft.quantity.trim() === '' || !Number.isInteger(Number(draft.quantity)) || Number(draft.quantity) < 0)) return 'Enter how many you have in stock.'
  if (draft.hasVariants && optionGroups(draft.variants).some((group) => !group.name.trim())) return 'Name each option, for example Size or Colour.'
  if (draft.hasVariants && draft.variants.length === 0) return 'Add at least one value, or turn options off.'
  return null
}

/** The body for creating (add) or saving (edit). Search text is left to Seltra unless the merchant chose to write it. */
export function draftToPayload(draft: ProductDraft, mode: 'add' | 'edit'): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: draft.name.trim(),
    price: draft.price.trim(),
    description: draft.description.trim(),
    category: draft.category.trim(),
    sku: draft.sku.trim() ? draft.sku.trim() : null,
    compareAtPrice: draft.compareAtPrice.trim() ? draft.compareAtPrice.trim() : null,
    status: draft.status,
    trackInventory: draft.trackInventory,
    quantity: draft.trackInventory ? Number(draft.quantity) : null,
    images: draft.images.map((image) => ({ url: image.url, alt: image.alt ?? null, isPrimary: image.isPrimary })),
    variants: draft.hasVariants
      ? draft.variants.map((variant) => ({ name: variant.name, value: variant.value, sku: variant.sku ?? null, price: variant.price ?? null, quantity: variant.quantity ?? null }))
      : [],
  }
  if (mode === 'add') { payload.currency = 'GHS'; if (!payload.sku) delete payload.sku; if (!payload.compareAtPrice) delete payload.compareAtPrice }
  if (draft.seoCustom) {
    payload.seoTitle = draft.seoTitle.trim() || null
    payload.seoDescription = draft.seoDescription.trim() || null
  } else if (mode === 'edit') {
    // Back to automatic: the server writes them again from the name and description.
    payload.seoTitle = null
    payload.seoDescription = null
  }
  return payload
}
