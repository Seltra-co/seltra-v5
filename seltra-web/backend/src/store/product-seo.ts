// Search-engine title and description for a product, written from what the merchant already entered, so nobody has to type
// them. Pure and deterministic: the same product always gets the same text. A merchant who types their own keeps it.

export const SEO_TITLE_MAX = 70
export const SEO_DESCRIPTION_MAX = 160

const squash = (value: unknown) => String(value ?? '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/[*_`#>~]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()

/** Cuts at a word boundary and marks the cut, so the text never ends mid-word. */
function shorten(text: string, max: number) {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.\-–—]+$/, '')}…`
}

export function buildProductSeo(product: { name: string; description?: string | null; category?: string | null; storeName?: string | null }) {
  const name = squash(product.name) || 'Product'
  const store = squash(product.storeName)
  const category = squash(product.category)
  const description = squash(product.description)

  const withStore = store ? `${name} | ${store}` : name
  const seoTitle = withStore.length <= SEO_TITLE_MAX ? withStore : shorten(name, SEO_TITLE_MAX)

  let body = description ? shorten(description, SEO_DESCRIPTION_MAX) : ''
  if (body && !/[.!?…]$/.test(body)) body = `${body}.`
  const tail = store ? ` Order online from ${store}.` : ' Order online.'
  let seoDescription: string
  if (!body) seoDescription = `${name}${category ? ` – ${category}` : ''}.${tail}`
  // A short description leaves room to say where it is sold.
  else seoDescription = body.length + tail.length <= SEO_DESCRIPTION_MAX ? `${body}${tail}` : body
  return { seoTitle, seoDescription: shorten(seoDescription, SEO_DESCRIPTION_MAX) }
}
