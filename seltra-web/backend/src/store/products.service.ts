// Canonical product service. One source of truth: the Product table, read at runtime by the deployed storefront via
// GET /storefront/:slug/products. There is no second catalog to diverge from, so "published" == status 'active'.
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { planLimits } from '../common/plan-limits'
import { CleanProduct, ProductInput, TRACKED_FIELDS, TrackedField, slugify, validateProduct } from './product-schema'
import { buildProductSeo } from './product-seo'

const include = { images: { orderBy: { position: 'asc' as const } }, variants: true }

type ProductWithRelations = Prisma.ProductGetPayload<{ include: typeof include }>

export interface GeneratedSyncResult {
  created: number
  updated: number
  unchanged: number
  /** AI proposed a change to something the merchant edited by hand: NOT applied; surfaced for the merchant to approve. */
  protectedChanges: Array<{ slug: string; fields: string[] }>
  rejected: Array<{ index: number; reason: string }>
}

const asArray = (value: Prisma.JsonValue | null | undefined): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []

function sameValue(a: unknown, b: unknown) { return JSON.stringify(a ?? null) === JSON.stringify(b ?? null) }

/** Current stored value of a tracked field, in the same shape validateProduct returns. */
function stored(product: ProductWithRelations, field: TrackedField): unknown {
  switch (field) {
    case 'price': return Number(product.price).toFixed(2)
    case 'compareAtPrice': return product.compareAtPrice == null ? null : Number(product.compareAtPrice).toFixed(2)
    case 'tags': return asArray(product.tags)
    case 'images': return product.images.map((i) => ({ url: i.url, alt: i.alt ?? null, isPrimary: i.isPrimary }))
    case 'variants': return product.variants.map((v) => ({ name: v.name, value: v.value, sku: v.sku ?? null, price: v.price == null ? null : Number(v.price).toFixed(2), quantity: v.quantity ?? null }))
    default: return (product as unknown as Record<string, unknown>)[field] ?? null
  }
}

function changedFields(product: ProductWithRelations, clean: Partial<CleanProduct>): TrackedField[] {
  return TRACKED_FIELDS.filter((field) => field in clean && !sameValue(stored(product, field), (clean as Record<string, unknown>)[field]))
}

function scalarData(clean: Partial<CleanProduct>): Prisma.ProductUncheckedUpdateManyInput {
  const { images: _images, variants: _variants, tags, ...rest } = clean
  return { ...rest, ...(tags !== undefined ? { tags } : {}) } as Prisma.ProductUncheckedUpdateManyInput
}

function relationData(clean: Partial<CleanProduct>, mode: 'create' | 'update' = 'update') {
  const reset = mode === 'update' ? { deleteMany: {} } : {}
  return {
    ...(clean.images !== undefined ? { images: { ...reset, create: clean.images.map((image, position) => ({ url: image.url, alt: image.alt ?? null, isPrimary: Boolean(image.isPrimary), position })) } } : {}),
    ...(clean.variants !== undefined ? { variants: { ...reset, create: clean.variants.map((v) => ({ name: v.name, value: v.value, sku: v.sku ?? null, price: v.price ?? null, quantity: v.quantity ?? null })) } } : {}),
  }
}

async function ownerPlan(ownerId: string | null) {
  return ownerId ? (await prisma.user.findUnique({ where: { id: ownerId }, select: { plan: true } }))?.plan : undefined
}

async function storeNameOf(tenantId: string) {
  return (await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }))?.name ?? null
}

const SEO_FIELDS = ['seoTitle', 'seoDescription'] as const

async function ensureCategory(tenantId: string, name?: string | null) {
  if (name) await prisma.category.createMany({ data: [{ tenantId, name }], skipDuplicates: true })
}

@Injectable()
export class ProductsService {
  async list(tenantId: string, q: { page: number; perPage: number; search?: string; status?: string; category?: string }) {
    const search = q.search?.trim().slice(0, 100)
    const where: Prisma.ProductWhereInput = {
      tenantId,
      ...(q.status && ['draft', 'active', 'archived'].includes(q.status) ? { status: q.status } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { sku: { contains: search, mode: 'insensitive' } }, { category: { contains: search, mode: 'insensitive' } }] } : {}),
    }
    const [data, total, storeName] = await Promise.all([
      prisma.product.findMany({ where, include, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.perPage, take: q.perPage }),
      prisma.product.count({ where }),
      storeNameOf(tenantId),
    ])
    return { data: data.map((product) => present(product, storeName)), total, page: q.page, perPage: q.perPage }
  }

  async get(tenantId: string, id: string) {
    const product = await prisma.product.findFirst({ where: { id, tenantId }, include })
    if (!product) throw new NotFoundException('Product not found')
    return present(product, await storeNameOf(tenantId))
  }

  async create(tenant: { id: string; ownerId: string | null }, input: ProductInput) {
    const clean = validateProduct(input, { partial: false })
    const [count, plan] = await Promise.all([prisma.product.count({ where: { tenantId: tenant.id } }), ownerPlan(tenant.ownerId)])
    const { maxProductsPerStore } = planLimits(plan)
    if (count >= maxProductsPerStore) throw new ConflictException({ code: 'PLAN_PRODUCT_LIMIT', message: `Your plan allows up to ${maxProductsPerStore} products for this store. Upgrade to Premium for more.` })
    const slug = await this.uniqueSlug(tenant.id, slugify(clean.name!))
    // The merchant never has to write search text: it is made from the name, description and category unless they typed their own.
    const storeName = await storeNameOf(tenant.id)
    const auto = buildProductSeo({ name: clean.name!, description: clean.description, category: clean.category, storeName })
    const created = await prisma.product.create({
      data: { ...(scalarData(clean) as Prisma.ProductUncheckedCreateInput), seoTitle: clean.seoTitle ?? auto.seoTitle, seoDescription: clean.seoDescription ?? auto.seoDescription, tenantId: tenant.id, slug, source: 'merchant', status: clean.status ?? 'active', currency: clean.currency ?? 'GHS', price: clean.price!, name: clean.name!, tags: clean.tags ?? [], ...relationData(clean, 'create') as object },
      include,
    })
    await ensureCategory(tenant.id, created.category)
    return present(created, storeName)
  }

  /** Merchant edit. Optimistic concurrency + records exactly which fields were hand-edited. */
  async update(tenantId: string, id: string, input: ProductInput, expectedVersion?: number) {
    const existing = await prisma.product.findFirst({ where: { id, tenantId }, include })
    if (!existing) throw new NotFoundException('Product not found')
    if (expectedVersion !== undefined && expectedVersion !== existing.version) throw this.conflict(existing.version)
    const clean = validateProduct(input, { partial: true, existing: { price: existing.price.toString(), compareAtPrice: existing.compareAtPrice?.toString() ?? null, trackInventory: existing.trackInventory, quantity: existing.quantity } })
    const storeName = await storeNameOf(tenantId)
    // Search text stays automatic until the merchant types their own; clearing it hands it back to automatic.
    const manualFields = new Set(asArray(existing.manualFields))
    const autoSeo: Partial<Pick<CleanProduct, 'seoTitle' | 'seoDescription'>> = {}
    const generated = buildProductSeo({
      name: clean.name ?? existing.name,
      description: 'description' in clean ? clean.description : existing.description,
      category: 'category' in clean ? clean.category : existing.category,
      storeName,
    })
    const wordsChanged = ['name', 'description', 'category'].some((key) => key in clean)
    const typed = { ...clean }
    for (const field of SEO_FIELDS) {
      const cleared = field in clean && clean[field] === null
      if (cleared) delete typed[field]
      if (field in typed) continue
      if (cleared || existing[field] == null || (!manualFields.has(field) && wordsChanged)) {
        if (generated[field] !== existing[field]) autoSeo[field] = generated[field]
        manualFields.delete(field)
      }
    }
    const changed = changedFields(existing, typed)
    if (!changed.length && !Object.keys(autoSeo).length) return present(existing, storeName)
    const manual = [...new Set([...manualFields, ...changed])]
    const updated = await prisma.$transaction(async (tx) => {
      // Atomic compare-and-set: a concurrent writer that bumped the version makes this match zero rows.
      const result = await tx.product.updateMany({ where: { id, tenantId, version: existing.version }, data: { ...scalarData(typed), ...autoSeo, manualFields: manual, version: { increment: 1 } } })
      if (result.count !== 1) throw this.conflict(existing.version)
      if (clean.images !== undefined || clean.variants !== undefined) {
        await tx.product.update({ where: { id }, data: relationData(clean) })
      }
      return tx.product.findUniqueOrThrow({ where: { id }, include })
    })
    await ensureCategory(tenantId, updated.category)
    return present(updated, storeName)
  }

  async remove(tenantId: string, id: string) {
    const result = await prisma.product.deleteMany({ where: { id, tenantId } })
    if (!result.count) throw new NotFoundException('Product not found')
    return { success: true, id }
  }

  /**
   * Agent catalog persistence. Idempotent (keyed by tenant + slug), so retries never duplicate products, and it never
   * overwrites what the merchant touched: protected fields are reported back instead of applied.
   */
  async upsertGenerated(tenant: { id: string; ownerId: string | null }, items: unknown[], opts: { source?: 'ai_generated' | 'synced' | 'imported' } = {}): Promise<GeneratedSyncResult> {
    const result: GeneratedSyncResult = { created: 0, updated: 0, unchanged: 0, protectedChanges: [], rejected: [] }
    if (!Array.isArray(items)) return result
    const { maxProductsPerStore } = planLimits(await ownerPlan(tenant.ownerId))
    let count = await prisma.product.count({ where: { tenantId: tenant.id } })
    const source = opts.source ?? 'ai_generated'
    const storeName = await storeNameOf(tenant.id)
    const seen = new Set<string>()

    for (const [index, raw] of items.slice(0, 200).entries()) {
      let clean: Partial<CleanProduct>
      try { clean = validateProduct((raw ?? {}) as ProductInput, { partial: false }) } catch (error) {
        result.rejected.push({ index, reason: error instanceof Error ? error.message.slice(0, 160) : 'invalid' }); continue
      }
      const requested = raw && typeof (raw as Record<string, unknown>).slug === 'string' ? slugify((raw as Record<string, string>).slug) : slugify(clean.name!)
      if (seen.has(requested)) { result.rejected.push({ index, reason: 'duplicate slug in batch' }); continue }
      seen.add(requested)

      const existing = await prisma.product.findUnique({ where: { tenantId_slug: { tenantId: tenant.id, slug: requested } }, include })
      if (!existing) {
        if (count >= maxProductsPerStore) { result.rejected.push({ index, reason: 'PLAN_PRODUCT_LIMIT' }); continue }
        try {
          const auto = buildProductSeo({ name: clean.name!, description: clean.description, category: clean.category, storeName })
          await prisma.product.create({ data: { ...(scalarData(clean) as Prisma.ProductUncheckedCreateInput), seoTitle: clean.seoTitle ?? auto.seoTitle, seoDescription: clean.seoDescription ?? auto.seoDescription, tenantId: tenant.id, slug: requested, source, status: clean.status ?? 'active', currency: clean.currency ?? 'GHS', price: clean.price!, name: clean.name!, tags: clean.tags ?? [], ...relationData(clean, 'create') as object } })
          await ensureCategory(tenant.id, clean.category)
          count++; result.created++
        } catch (error) {
          if ((error as { code?: string }).code === 'P2002') { result.unchanged++; continue } // lost a race with a concurrent retry: already exists
          throw error
        }
        continue
      }
      // Merchant-created products belong to the merchant: the agent may never rewrite them.
      const protectedFields = new Set(asArray(existing.manualFields))
      const diff = changedFields(existing, clean)
      if (existing.source === 'merchant') { if (diff.length) result.protectedChanges.push({ slug: requested, fields: diff }); else result.unchanged++; continue }
      const blocked = diff.filter((f) => protectedFields.has(f))
      const applicable = diff.filter((f) => !protectedFields.has(f))
      if (blocked.length) result.protectedChanges.push({ slug: requested, fields: blocked })
      if (!applicable.length) { if (!blocked.length) result.unchanged++; continue }
      const subset = Object.fromEntries(applicable.map((f) => [f, (clean as Record<string, unknown>)[f]])) as Partial<CleanProduct>
      const updated = await prisma.product.updateMany({ where: { id: existing.id, tenantId: tenant.id, version: existing.version }, data: { ...scalarData(subset), version: { increment: 1 } } })
      if (updated.count !== 1) { result.unchanged++; continue } // merchant edited in the meantime: their change wins
      if (subset.images !== undefined || subset.variants !== undefined) await prisma.product.update({ where: { id: existing.id }, data: relationData(subset) })
      await ensureCategory(tenant.id, subset.category)
      result.updated++
    }
    return result
  }

  private async uniqueSlug(tenantId: string, base: string) {
    for (let i = 0; i < 50; i++) {
      const candidate = i === 0 ? base : `${base.slice(0, 54)}-${i + 1}`
      if (!(await prisma.product.findUnique({ where: { tenantId_slug: { tenantId, slug: candidate } }, select: { id: true } }))) return candidate
    }
    return `${base.slice(0, 48)}-${Date.now().toString(36)}`
  }

  private conflict(currentVersion: number) {
    return new ConflictException({ code: 'PRODUCT_VERSION_CONFLICT', message: 'This product was changed elsewhere. Reload it and apply your edit again.', currentVersion })
  }
}

/** API shape: raw product + derived merchant/storefront state. Decimals serialise as strings (unchanged from v4). */
function present(product: ProductWithRelations, storeName?: string | null) {
  const manual = asArray(product.manualFields)
  return {
    ...product,
    manualFields: manual,
    // What search engines will show if the merchant has not written their own, and whether they have.
    seoAuto: buildProductSeo({ name: product.name, description: product.description, category: product.category, storeName }),
    seoCustom: manual.includes('seoTitle') || manual.includes('seoDescription'),
    // Runtime catalog model: the storefront reads active products live, so state is derived, never "pending".
    storefront: product.status === 'active' ? 'live' : 'hidden',
    lowStock: product.trackInventory && product.quantity != null && product.quantity <= 5,
  }
}

/**
 * Decrements tracked stock for a paid order. Called once per newly created order (order creation is idempotent per
 * payment reference). Never goes below zero and never throws into the payment flow.
 */
export async function decrementStock(tenantId: string, lines: Array<{ productId: string; quantity: number }>): Promise<void> {
  for (const line of lines) {
    if (!line.productId || !Number.isInteger(line.quantity) || line.quantity < 1) continue
    try {
      const done = await prisma.product.updateMany({ where: { id: line.productId, tenantId, trackInventory: true, quantity: { gte: line.quantity } }, data: { quantity: { decrement: line.quantity }, version: { increment: 1 } } })
      if (!done.count) await prisma.product.updateMany({ where: { id: line.productId, tenantId, trackInventory: true, quantity: { gt: 0 } }, data: { quantity: 0, version: { increment: 1 } } })
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', event: 'stock_decrement_failed', tenantId, productId: line.productId, errorName: error instanceof Error ? error.name : 'unknown' }))
    }
  }
}
