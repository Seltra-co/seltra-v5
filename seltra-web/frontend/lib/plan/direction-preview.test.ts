import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contrast, fontHref, fontStack, photoQueryFor, previewModel, readableOn, type DesignDirection } from './direction-preview.ts'

const editorial: DesignDirection = {
  id: 'a', version: 1, name: 'Heritage editorial', rationale: 'Large photography sells the craft.',
  layout: 'Full-bleed hero, story, grid, footer', navigation: 'Top bar with Shop, Our story and Cart',
  palette: { background: '#FAF6EF', surface: '#F1E8D8', text: '#1E1A16', primary: '#8A3B12', accent: '#D9A441' },
  typography: { display: 'Cormorant Garamond', body: 'Lora' }, density: 'airy', imagery: 'full-bleed photo',
  sections: [{ kind: 'hero-editorial' }, { kind: 'story' }, { kind: 'product-grid' }, { kind: 'footer' }],
}
const market: DesignDirection = {
  id: 'b', version: 1, name: 'Market bold', rationale: 'Quick buttons turn browsers into buyers.',
  layout: 'Offer hero, categories, carousel, footer', navigation: 'Sticky bottom bar on mobile: Home, Search, Bag',
  palette: { background: '#0F172A', surface: '#1E293B', text: '#F8FAFC', primary: '#22C55E', accent: '#F59E0B' },
  typography: { display: 'Syne', body: 'DM Sans' }, density: 'compact', imagery: 'product cutouts',
  sections: [{ kind: 'hero-offer' }, { kind: 'category-strip' }, { kind: 'product-carousel' }, { kind: 'footer' }],
}
const merchant = { storeName: 'Kente House', products: [{ name: 'Kente stole', price: 'GH₵ 450' }, { name: 'Adinkra cloth', price: 'GH₵ 220' }] }

test('uses the merchant’s real name and products in the sections the direction asks for, in order', () => {
  const model = previewModel(editorial, merchant)
  assert.deepEqual(model.blocks.map((b) => b.kind), ['hero', 'story', 'products', 'footer'])
  const hero = model.blocks[0]
  assert.equal(hero.kind === 'hero' && hero.title, 'Kente House')
  const products = model.blocks[2]
  assert.deepEqual(products.kind === 'products' && products.items.map((i) => i.name), ['Kente stole', 'Adinkra cloth'])
})

test('a merchant with no products yet still sees a realistic shop', () => {
  const model = previewModel(market, { storeName: '' })
  const products = model.blocks.find((b) => b.kind === 'products')
  assert.ok(products && products.kind === 'products' && products.items.length >= 4)
  assert.equal(model.blocks.at(-1)?.kind === 'footer' && (model.blocks.at(-1) as { storeName: string }).storeName, 'Your store')
})

test('two different directions render differently (layout, navigation, look, density)', () => {
  const a = previewModel(editorial, merchant)
  const b = previewModel(market, merchant)
  assert.notDeepEqual(a.blocks.map((x) => x.kind), b.blocks.map((x) => x.kind))
  assert.equal(a.nav.placement, 'top')
  assert.equal(b.nav.placement, 'bottom')
  assert.deepEqual(a.nav.items, ['Shop', 'Our story', 'Cart'])
  assert.deepEqual(b.nav.items, ['Home', 'Search', 'Bag'])
  assert.notEqual(a.colours.background, b.colours.background)
  assert.notEqual(a.fonts.display, b.fonts.display)
  assert.ok(a.spacing.section > b.spacing.section)
})

test('text is always readable: an unreadable spec colour is replaced with black or white', () => {
  assert.equal(readableOn('#FFFFFF', '#F5F5F5'), '#111111')
  assert.equal(readableOn('#0F172A', '#1E293B'), '#FFFFFF')
  assert.equal(readableOn('#FAF6EF', '#1E1A16'), '#1E1A16')
  const model = previewModel({ ...market, palette: { ...market.palette, text: '#1E293B' } }, merchant)
  assert.ok(contrast(model.colours.background, model.colours.text) >= 4.5)
  assert.ok(contrast(model.colours.primary, model.colours.onPrimary) >= 4.5)
})

test('fonts come only from the allow-list, with a sensible fallback', () => {
  assert.equal(fontStack('Lora'), '"Lora", Georgia, "Times New Roman", serif')
  assert.equal(fontStack('Comic Sans'), 'system-ui, -apple-system, "Segoe UI", sans-serif')
  assert.equal(fontHref(editorial), 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;600;700&family=Lora:wght@400;600;700&display=swap')
  assert.equal(fontHref({ typography: { display: 'Evil Font', body: 'x' } }), undefined)
})

test('unknown section kinds are skipped rather than invented', () => {
  const model = previewModel({ ...editorial, sections: [{ kind: 'hero-split' }, { kind: 'mystery' as never }, { kind: 'footer' }] }, merchant)
  assert.deepEqual(model.blocks.map((b) => b.kind), ['hero', 'footer'])
})

test('a direction with its own copy and found photos reads like a real store', () => {
  const photos = Array.from({ length: 6 }, (_, i) => ({ url: `https://images.unsplash.com/p${i}?w=1400`, thumbUrl: `https://images.unsplash.com/p${i}?w=600`, alt: 'kente', credit: `P${i} on Unsplash` }))
  const withCopy: DesignDirection = { ...market, copy: { headline: 'Bold kente, delivered fast', cta: 'Shop now', products: [{ name: 'Kente stole', price: 'GH₵ 450' }, { name: 'Smock', price: 'GH₵ 380' }], categories: ['Stoles', 'Smocks', 'Bags'] } }
  const model = previewModel(withCopy, { storeName: 'Kente House', photos })
  const hero = model.blocks[0]
  assert.equal(hero.kind === 'hero' && hero.title, 'Bold kente, delivered fast')
  assert.equal(hero.kind === 'hero' && hero.imageUrl, 'https://images.unsplash.com/p0?w=1400')
  const products = model.blocks.find((b) => b.kind === 'products')
  assert.deepEqual(products?.kind === 'products' && products.items.map((i) => [i.name, i.price, Boolean(i.imageUrl)]), [['Kente stole', 'GH₵ 450', true], ['Smock', 'GH₵ 380', true]])
  const cats = model.blocks.find((b) => b.kind === 'categories')
  assert.deepEqual(cats?.kind === 'categories' && cats.items.map((c) => c.name), ['Stoles', 'Smocks', 'Bags'])
  assert.ok(model.credits.length > 0)
  // The merchant's own products still win over the direction's examples.
  const own = previewModel(withCopy, { ...merchant, photos })
  const ownProducts = own.blocks.find((b) => b.kind === 'products')
  assert.deepEqual(ownProducts?.kind === 'products' && ownProducts.items.map((i) => i.name), ['Kente stole', 'Adinkra cloth'])
  assert.equal(photoQueryFor({ ...withCopy, copy: { ...withCopy.copy!, photoQuery: 'kente market stall' } }, 'Kente House'), 'kente market stall')
  assert.equal(photoQueryFor(market, 'Kente House'), 'Kente House Market bold')
})

test('without photos the preview still renders, with no credits', () => {
  const model = previewModel(editorial, merchant)
  assert.equal(model.credits.length, 0)
  const hero = model.blocks[0]
  assert.equal(hero.kind === 'hero' && hero.imageUrl, undefined)
})

test('the shop name the merchant gave in the conversation beats the store record\'s project name', () => {
  const named = { ...market, copy: { storeName: 'Nkuto Naturals', headline: 'Shea from the north', products: [], categories: [] } }
  assert.equal(previewModel(named, { storeName: 'In Accra Selling Project' }).storeName, 'Nkuto Naturals')
  assert.equal(previewModel(market, { storeName: 'In Accra Selling Project' }).storeName, 'In Accra Selling Project')
})

test('a menu described in a sentence shows only its links, as a top bar', () => {
  const model = previewModel({
    ...editorial,
    navigation: 'Sticky top bar with the logo left, category links (Shea Butter, Black Soap, Oils, Hair, Gifts) centre, and a search icon plus cart with item count right. On mobile it collapses to a hamburger with the',
  }, merchant)
  assert.equal(model.nav.placement, 'top')
  assert.deepEqual(model.nav.items, ['Shea Butter', 'Black Soap', 'Oils', 'Hair', 'Gifts'])
})

test('a real sidebar is still a side menu', () => {
  assert.equal(previewModel({ ...editorial, navigation: 'Left sidebar with Shop, Story, Journal and Cart' }, merchant).nav.placement, 'side')
})
