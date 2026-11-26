// Live canonical-catalog test against real Postgres. Creates a throwaway tenant and deletes it (cascade) afterwards.
// Run: RUN_PROJECT_SERVICES_LIVE=1 npx jest src/__tests__/products.live.test.ts
import { randomUUID } from 'node:crypto'

const live = process.env.RUN_PROJECT_SERVICES_LIVE === '1'
if (live) require('dotenv').config()
jest.setTimeout(180_000)

import { prisma } from '../db'
import { ProductsService, decrementStock } from '../store/products.service'

;(live ? describe : describe.skip)('canonical products (live Postgres)', () => {
  const service = new ProductsService()
  const tag = randomUUID().slice(0, 8)
  const slugA = `live-test-a-${tag}`
  const slugB = `live-test-b-${tag}`
  let tenantA: { id: string; ownerId: string | null }
  let tenantB: { id: string; ownerId: string | null }

  const mk = (slug: string) => prisma.tenant.create({ data: { name: slug, slug, canonical: {}, status: 'active' }, select: { id: true, ownerId: true } })

  beforeAll(async () => { tenantA = await mk(slugA); tenantB = await mk(slugB) })
  afterAll(async () => { await prisma.tenant.deleteMany({ where: { slug: { in: [slugA, slugB] } } }) })

  const generated = (over: Record<string, unknown> = {}) => ({
    name: 'Shea Glow Butter', price: '45', description: 'AI copy', category: 'Skincare', sku: 'SKU-1',
    images: [{ url: 'https://images.example.com/shea.jpg', alt: 'Shea butter jar' }],
    variants: [{ name: 'Size', value: '250g' }, { name: 'Size', value: '500g', price: '80' }], ...over,
  })

  it('persists agent products, marks provenance, and creates the category', async () => {
    const r = await service.upsertGenerated(tenantA, [generated(), generated({ name: 'Black Soap', sku: 'SKU-2' })])
    expect(r).toMatchObject({ created: 2, updated: 0, unchanged: 0, rejected: [] })
    const list = await service.list(tenantA.id, { page: 1, perPage: 20 })
    expect(list.total).toBe(2)
    expect(list.data[0]).toMatchObject({ source: 'ai_generated', status: 'active', storefront: 'live', version: 1 })
    expect(list.data.find((p) => p.slug === 'shea-glow-butter')!.images[0]).toMatchObject({ alt: 'Shea butter jar', isPrimary: true, position: 0 })
    expect((await prisma.category.findMany({ where: { tenantId: tenantA.id } })).map((c) => c.name)).toEqual(['Skincare'])
  })

  it('is idempotent: re-running the same sync creates no duplicates', async () => {
    const again = await service.upsertGenerated(tenantA, [generated(), generated({ name: 'Black Soap', sku: 'SKU-2' })])
    expect(again).toMatchObject({ created: 0, updated: 0, unchanged: 2 })
    expect((await service.list(tenantA.id, { page: 1, perPage: 20 })).total).toBe(2)
  })

  it('rejects invalid agent items without failing the batch', async () => {
    const r = await service.upsertGenerated(tenantA, [{ name: '', price: 'abc' }, generated({ name: 'Honey Scrub', sku: 'SKU-3' })])
    expect(r.created).toBe(1)
    expect(r.rejected).toHaveLength(1)
  })

  it('lets the merchant edit, tracks manual fields, and bumps the version', async () => {
    const [shea] = (await service.list(tenantA.id, { page: 1, perPage: 20, search: 'shea' })).data
    const edited = await service.update(tenantA.id, shea.id, { price: '60', quantity: 9, trackInventory: true, status: 'active' }, shea.version)
    expect(edited).toMatchObject({ price: expect.anything(), version: 2, quantity: 9, trackInventory: true })
    expect(edited.manualFields.sort()).toEqual(['price', 'quantity', 'trackInventory'])
    expect(Number(edited.price)).toBe(60)
  })

  it('protects merchant edits from a later AI regeneration but still applies untouched fields', async () => {
    const r = await service.upsertGenerated(tenantA, [generated({ price: '50', description: 'Brand new AI copy' })])
    expect(r.protectedChanges).toEqual([{ slug: 'shea-glow-butter', fields: ['price'] }])
    expect(r.updated).toBe(1)
    const [shea] = (await service.list(tenantA.id, { page: 1, perPage: 20, search: 'shea' })).data
    expect(Number(shea.price)).toBe(60) // merchant value survived
    expect(shea.description).toBe('Brand new AI copy') // untouched field was refreshed
  })

  it('never lets the agent rewrite a merchant-created product', async () => {
    const mine = await service.create({ ...tenantA, ownerId: null }, { name: 'My Own Candle', price: '30' })
    expect(mine.source).toBe('merchant')
    const r = await service.upsertGenerated(tenantA, [{ name: 'My Own Candle', price: '5' }])
    expect(r).toMatchObject({ updated: 0, created: 0, protectedChanges: [{ slug: 'my-own-candle', fields: ['price'] }] })
    expect(Number((await service.get(tenantA.id, mine.id)).price)).toBe(30)
  })

  it('detects concurrent edits (stale expectedVersion) and leaves the data untouched', async () => {
    const [shea] = (await service.list(tenantA.id, { page: 1, perPage: 20, search: 'shea' })).data
    await expect(service.update(tenantA.id, shea.id, { name: 'Stale rename' }, shea.version - 1)).rejects.toMatchObject({ status: 409 })
    expect((await service.get(tenantA.id, shea.id)).name).toBe('Shea Glow Butter')
  })

  it('validates on the server with field-level errors', async () => {
    const [shea] = (await service.list(tenantA.id, { page: 1, perPage: 20, search: 'shea' })).data
    await expect(service.update(tenantA.id, shea.id, { price: '-5' })).rejects.toMatchObject({ status: 400 })
    await expect(service.update(tenantA.id, shea.id, { compareAtPrice: '10' })).rejects.toMatchObject({ status: 400 })
  })

  it('replaces images and variants atomically, hides archived products from the storefront filter', async () => {
    const [soap] = (await service.list(tenantA.id, { page: 1, perPage: 20, search: 'black soap' })).data
    const updated = await service.update(tenantA.id, soap.id, { status: 'archived', images: [{ url: 'https://images.example.com/a.jpg' }, { url: 'https://images.example.com/b.jpg', isPrimary: true }], variants: [{ name: 'Scent', value: 'Citrus', quantity: 3 }] })
    expect(updated).toMatchObject({ status: 'archived', storefront: 'hidden' })
    expect(updated.images.map((i) => [i.url.split('/').pop(), i.isPrimary])).toEqual([['a.jpg', false], ['b.jpg', true]])
    expect(updated.variants).toHaveLength(1)
    const active = await prisma.product.count({ where: { tenantId: tenantA.id, status: 'active' } })
    const all = await prisma.product.count({ where: { tenantId: tenantA.id } })
    expect(active).toBeLessThan(all)
  })

  it('is tenant-scoped: another store cannot read, edit or delete these products', async () => {
    const [shea] = (await service.list(tenantA.id, { page: 1, perPage: 20, search: 'shea' })).data
    await expect(service.get(tenantB.id, shea.id)).rejects.toMatchObject({ status: 404 })
    await expect(service.update(tenantB.id, shea.id, { name: 'pwn' })).rejects.toMatchObject({ status: 404 })
    await expect(service.remove(tenantB.id, shea.id)).rejects.toMatchObject({ status: 404 })
    expect((await service.list(tenantB.id, { page: 1, perPage: 20 })).total).toBe(0)
    // Same slug in another tenant is a different product.
    expect((await service.upsertGenerated(tenantB, [generated()])).created).toBe(1)
  })

  it('searches and filters', async () => {
    expect((await service.list(tenantA.id, { page: 1, perPage: 20, search: 'candle' })).total).toBe(1)
    expect((await service.list(tenantA.id, { page: 1, perPage: 20, status: 'archived' })).total).toBe(1)
    expect((await service.list(tenantA.id, { page: 1, perPage: 20, search: "'; DROP TABLE \"Product\"; --" })).total).toBe(0)
  })

  it('decrements tracked stock once per paid line and never below zero', async () => {
    const [shea] = (await service.list(tenantA.id, { page: 1, perPage: 20, search: 'shea' })).data
    await decrementStock(tenantA.id, [{ productId: shea.id, quantity: 4 }])
    expect((await service.get(tenantA.id, shea.id)).quantity).toBe(5)
    await decrementStock(tenantA.id, [{ productId: shea.id, quantity: 50 }])
    expect((await service.get(tenantA.id, shea.id)).quantity).toBe(0)
    await decrementStock(tenantB.id, [{ productId: shea.id, quantity: 1 }]) // wrong tenant: no effect, no throw
  })

  it('delete removes the product and its relations', async () => {
    const [candle] = (await service.list(tenantA.id, { page: 1, perPage: 20, search: 'candle' })).data
    await service.remove(tenantA.id, candle.id)
    await expect(service.get(tenantA.id, candle.id)).rejects.toMatchObject({ status: 404 })
  })
})
