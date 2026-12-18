// Search, answer-engine and AI visibility for a published store. Each store is described as its own business: nothing
// here ties it to Seltra Company, and the canonical address is always the store's own.
//
// Tiers: a free store gets a basic, correct identity (title, description, canonical, social card basics, a small
// structured-data graph, robots.txt, a one-page sitemap and its own favicon). A premium store also gets its catalogue
// as structured data, a richer social card, and an llms.txt for AI assistants.

const GENERIC_TITLE = /^\s*(|vite(\s|\+|$).*|react(\s+app)?|my\s+app|untitled|index|home|welcome\s+to\s+your.*|dyad.*|document|app)\s*$/i

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

export function isGenericTitle(title) { return GENERIC_TITLE.test(String(title ?? '')) }

/** Only what the Backend is expected to send, bounded; anything else is dropped. */
export function cleanBranding(body) {
  const str = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
  const products = Array.isArray(body?.products) ? body.products.slice(0, 24).map((p) => ({
    name: str(p?.name, 120), description: str(p?.description, 300), price: /^\d{1,9}(\.\d{1,4})?$/.test(String(p?.price)) ? String(p.price) : '',
    currency: /^[A-Z]{3}$/.test(String(p?.currency)) ? p.currency : 'GHS',
    image: typeof p?.image === 'string' && /^https:\/\//.test(p.image) && p.image.length < 500 ? p.image : null,
    inStock: p?.inStock !== false,
  })).filter((p) => p.name) : []
  return {
    badge: body?.badge === true,
    tier: body?.tier === 'premium' ? 'premium' : 'free',
    name: str(body?.name, 80), description: str(body?.description, 300), businessType: str(body?.businessType, 80),
    city: str(body?.city, 80), country: str(body?.country, 80), shipping: str(body?.shipping, 200),
    color: /^#[0-9a-fA-F]{6}$/.test(String(body?.color)) ? body.color : null,
    products,
  }
}

function hueOf(text) { let h = 0; for (const ch of String(text)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % 360 }

/** A rounded tile with the store's initial: its own favicon, in its own colour. */
export function monogramSvg(name, color, slug) {
  const letter = ([...String(name || slug || 'S').trim()][0] || 'S').toUpperCase()
  const bg = color || `hsl(${hueOf(slug || name)} 62% 42%)`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="${escapeHtml(bg)}"/><text x="32" y="33" text-anchor="middle" dominant-baseline="central" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="36" font-weight="700" fill="#fff">${escapeHtml(letter)}</text></svg>`
}

/** A store's own robots.txt, with the sitemap line added when the file does not point to one. */
export function withSitemapLine(text, origin) {
  const body = String(text ?? '')
  if (/^\s*sitemap\s*:/im.test(body)) return body
  return `${body.replace(/\s+$/, '')}${body.trim() ? '\n\n' : ''}Sitemap: ${origin}/sitemap.xml\n`
}

export function robotsTxt(origin) { return `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n` }

export function sitemapXml(origin) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${escapeHtml(origin)}/</loc></url>\n</urlset>\n`
}

export function describe(b) {
  if (b.description) return b.description
  const where = [b.city, b.country].filter(Boolean).join(', ')
  if (b.businessType && where) return `${b.name} is a ${b.businessType.toLowerCase()} in ${where}. Browse and order online.`
  if (b.businessType) return `${b.name} is a ${b.businessType.toLowerCase()}. Browse and order online.`
  return `${b.name}. Browse and order online.`
}

/** AI assistants read this: who the business is and what it sells, in plain text. Premium stores only. */
export function llmsTxt(origin, b) {
  const where = [b.city, b.country].filter(Boolean).join(', ')
  const lines = [`# ${b.name}`, '', `> ${describe(b)}`, '', '## About']
  if (b.businessType) lines.push(`- Business: ${b.businessType}`)
  if (where) lines.push(`- Location: ${where}`)
  lines.push(`- Website: ${origin}/`, '')
  if (b.products.length) {
    lines.push('## Products')
    for (const p of b.products) lines.push(`- [${p.name}](${origin}/)${p.price ? ` — ${p.currency} ${p.price}` : ''}${p.inStock ? '' : ' (out of stock)'}${p.description ? `: ${p.description}` : ''}`)
    lines.push('')
  }
  if (b.shipping) lines.push('## Delivery', `- ${b.shipping}`, '')
  return lines.join('\n')
}

function jsonLdScript(graph) {
  return `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>`
}

export function structuredData(origin, b, title, ownDescription = '') {
  const home = `${origin}/`
  const text = ownDescription || describe(b)
  const graph = [{ '@type': 'WebSite', '@id': `${home}#website`, url: home, name: b.name, description: text, publisher: { '@id': `${home}#business` } }]
  const business = { '@type': b.tier === 'premium' ? 'Store' : 'Organization', '@id': `${home}#business`, name: b.name, url: home, description: text }
  if (b.tier === 'premium') {
    if (b.city || b.country) business.address = { '@type': 'PostalAddress', ...(b.city ? { addressLocality: b.city } : {}), ...(b.country ? { addressCountry: b.country } : {}) }
    if (b.products[0]?.image) business.image = b.products[0].image
    graph.push(business)
    if (b.products.length) {
      graph.push({
        '@type': 'ItemList', '@id': `${home}#catalog`, name: `${b.name} products`,
        itemListElement: b.products.map((p, i) => ({
          '@type': 'ListItem', position: i + 1,
          item: {
            '@type': 'Product', name: p.name, ...(p.description ? { description: p.description } : {}), ...(p.image ? { image: p.image } : {}), brand: { '@id': `${home}#business` },
            ...(p.price ? { offers: { '@type': 'Offer', price: p.price, priceCurrency: p.currency, availability: p.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', url: home, seller: { '@id': `${home}#business` } } } : {}),
          },
        })),
      })
    }
  } else graph.push(business)
  return jsonLdScript(graph)
}

export function pageTitle(b) {
  if (b.tier === 'premium' && b.businessType) return `${b.name} | ${b.businessType}${b.city ? ` in ${b.city}` : ''}`.slice(0, 70)
  return b.name
}

/** The tags a page is missing, to be placed at the end of <head>. `seen` says what the page already has. */
export function missingHead(origin, pathname, b, seen) {
  const out = []
  const title = seen.title || pageTitle(b)
  // The store's own description beats a generic one built from its name.
  const description = seen.descriptionText || describe(b)
  const canonical = `${origin}${pathname === '/index.html' ? '/' : pathname.replace(/\/index\.html$/, '/')}`
  if (!seen.icon) out.push('<link rel="icon" type="image/svg+xml" href="/seltra-favicon.svg">')
  if (!seen.description) out.push(`<meta name="description" content="${escapeHtml(description)}">`)
  if (!seen.canonical) out.push(`<link rel="canonical" href="${escapeHtml(canonical)}">`)
  if (!seen.og) {
    out.push(`<meta property="og:type" content="website"><meta property="og:site_name" content="${escapeHtml(b.name)}"><meta property="og:title" content="${escapeHtml(title)}"><meta property="og:description" content="${escapeHtml(description)}"><meta property="og:url" content="${escapeHtml(canonical)}">`)
    if (b.tier === 'premium' && b.products[0]?.image) out.push(`<meta property="og:image" content="${escapeHtml(b.products[0].image)}">`)
  }
  if (b.tier === 'premium' && !seen.twitter) {
    out.push(`<meta name="twitter:card" content="${b.products[0]?.image ? 'summary_large_image' : 'summary'}"><meta name="twitter:title" content="${escapeHtml(title)}"><meta name="twitter:description" content="${escapeHtml(description)}">`)
    if (b.products[0]?.image) out.push(`<meta name="twitter:image" content="${escapeHtml(b.products[0].image)}">`)
  }
  if (!seen.ld) out.push(structuredData(origin, b, title, seen.descriptionText))
  return out.join('\n')
}
