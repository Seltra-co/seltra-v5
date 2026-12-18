import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanBranding, isGenericTitle, llmsTxt, missingHead, monogramSvg, pageTitle, robotsTxt, sitemapXml, structuredData } from './store-seo.js'
import { syntheticFile } from './worker.js'

const free = cleanBranding({ badge: true, tier: 'free', name: 'Adwoa Shea', businessType: 'Skincare shop', city: 'Accra', country: 'Ghana' })
const pro = cleanBranding({
  badge: false, tier: 'premium', name: 'Kente & Co', businessType: 'Fashion store', city: 'Kumasi', country: 'Ghana', shipping: '2-3 days',
  products: [{ name: 'Kente scarf', description: 'Hand woven', price: '120.00', currency: 'GHS', image: 'https://cdn.seltra.co/media/a.png', inStock: true }, { name: '', price: '1' }],
})
const origin = 'https://kente.seltra.co'

test('only well-formed branding is accepted', () => {
  assert.equal(pro.products.length, 1)
  assert.equal(cleanBranding({ badge: true, products: [{ name: 'x', price: 'free; drop', image: 'javascript:alert(1)' }] }).products[0].price, '')
  assert.equal(cleanBranding({ badge: true, products: [{ name: 'x', image: 'javascript:alert(1)' }] }).products[0].image, null)
  assert.equal(cleanBranding({ color: 'red' }).color, null)
})

test('a generic starter title is replaced, a real one is kept', () => {
  for (const t of ['', 'Vite + React + TS', 'Welcome to Your New App', 'Untitled']) assert.equal(isGenericTitle(t), true, t)
  for (const t of ['Adwoa Shea', 'Kente & Co | Fashion']) assert.equal(isGenericTitle(t), false, t)
})

test('every store gets its own favicon, never the Seltra mark, in its own colour', () => {
  const svg = monogramSvg('Kente & Co', '#aa3300', 'kente')
  assert.match(svg, />K</)
  assert.match(svg, /#aa3300/)
  assert.doesNotMatch(monogramSvg('<script>', null, 'x'), /<script>/)
})

test('a free store gets a basic identity pointing at its own address, and no catalogue', () => {
  const head = missingHead(origin, '/', free, { title: '' })
  assert.match(head, /rel="icon"[^>]*seltra-favicon\.svg/)
  assert.match(head, /rel="canonical" href="https:\/\/kente\.seltra\.co\/"/)
  assert.match(head, /og:site_name" content="Adwoa Shea"/)
  assert.match(head, /skincare shop in Accra, Ghana/)
  assert.doesNotMatch(head, /twitter:|"Product"|ItemList/)
  assert.doesNotMatch(head, /Seltra Company/)
})

test('a premium store adds its catalogue, social card and offers, still as its own business', () => {
  const head = missingHead(origin, '/', pro, { title: '' })
  assert.match(head, /twitter:card" content="summary_large_image"/)
  assert.match(head, /"@type":"Store"/)
  assert.match(head, /"@type":"Product"/)
  assert.match(head, /"priceCurrency":"GHS"/)
  assert.match(head, /og:image" content="https:\/\/cdn\.seltra\.co/)
  assert.equal(pageTitle(pro), 'Kente & Co | Fashion store in Kumasi')
})

test('what the page already has is left alone', () => {
  const head = missingHead(origin, '/', pro, { title: 'Mine', icon: true, description: true, canonical: true, og: true, twitter: true, ld: true })
  assert.equal(head, '')
})

test('canonical drops index.html and never carries a query', () => {
  assert.match(missingHead(origin, '/index.html', free, {}), /href="https:\/\/kente\.seltra\.co\/"/)
  assert.match(missingHead(origin, '/shop/index.html', free, {}), /href="https:\/\/kente\.seltra\.co\/shop\/"/)
})

test('structured data cannot break out of its script tag', () => {
  const evil = cleanBranding({ badge: true, name: '</script><script>alert(1)</script>' })
  assert.equal(structuredData(origin, evil, 't').slice(30).includes('</script>'), true) // only the closing tag of our own element
  assert.equal((structuredData(origin, evil, 't').match(/<\/script>/g) || []).length, 1)
})

test('robots, sitemap and llms.txt describe the store itself', () => {
  assert.match(robotsTxt(origin), /Sitemap: https:\/\/kente\.seltra\.co\/sitemap\.xml/)
  assert.match(sitemapXml(origin), /<loc>https:\/\/kente\.seltra\.co\/<\/loc>/)
  const llms = llmsTxt(origin, pro)
  assert.match(llms, /^# Kente & Co/)
  assert.match(llms, /Kente scarf.*GHS 120\.00/)
  assert.match(llms, /2-3 days/)
})

test('llms.txt is a premium feature, the rest is for every store', () => {
  const url = new URL(`${origin}/`)
  assert.equal(syntheticFile('llms.txt', url, free, 'kente', 'd1'), null)
  assert.equal(syntheticFile('llms.txt', url, pro, 'kente', 'd1').status, 200)
  for (const p of ['robots.txt', 'sitemap.xml', 'seltra-favicon.svg']) assert.equal(syntheticFile(p, url, free, 'kente', 'd1').status, 200)
  assert.equal(syntheticFile('robots.txt', url, { name: '', products: [] }, 'kente', 'd1'), null)
})

test('a store robots.txt gets a sitemap line only when it has none', async () => {
  const { withSitemapLine } = await import('./store-seo.js')
  assert.equal(withSitemapLine('User-agent: *\nAllow: /\n', 'https://a.seltra.co'), 'User-agent: *\nAllow: /\n\nSitemap: https://a.seltra.co/sitemap.xml\n')
  const own = 'User-agent: *\nSitemap: https://a.seltra.co/own.xml\n'
  assert.equal(withSitemapLine(own, 'https://a.seltra.co'), own)
  assert.equal(withSitemapLine('', 'https://a.seltra.co'), 'Sitemap: https://a.seltra.co/sitemap.xml\n')
})

test("a store's own page description is used for its social card and structured data", () => {
  const b = cleanBranding({ badge: true, tier: 'free', name: 'Tech2Solution' })
  const html = missingHead('https://t.seltra.co', '/', b, { icon: true, description: true, descriptionText: 'Laptops and networking gear in Accra.', canonical: false, og: false, twitter: false, ld: false, title: 'Tech2Solution' })
  assert.match(html, /og:description" content="Laptops and networking gear in Accra\."/)
  assert.match(html, /"description":"Laptops and networking gear in Accra\."/)
  assert.doesNotMatch(html, /Browse and order online/)
})
