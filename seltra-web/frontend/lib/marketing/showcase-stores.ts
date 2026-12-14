/** Live stores built on Seltra, shown on the home page carousel and the Businesses page. */

export const businessVerticals = [
  'Food & Drink',
  'Beauty & Skincare',
  'Home & Living',
  'Electronics',
  'Farm & Wholesale',
  'Digital & Services',
  'More businesses',
] as const

export type BusinessVertical = (typeof businessVerticals)[number]

export type ShowcaseStore = {
  name: string
  /** What the store sells, in a few words. */
  category: string
  vertical: BusinessVertical
  image: string
  /** The store's seltra.co address. */
  url: string
  /** The merchant's own domain, when connected, e.g. "shop.adwoashea.com". */
  customDomain?: string
  /** One line about the store, shown on hover. */
  line: string
}

export const showcaseStores: ShowcaseStore[] = [
  {
    name: 'Sweet Crumb Bakehouse',
    category: 'Bakery',
    vertical: 'Food & Drink',
    image: '/seltra/showcase-sweet-crumb-bakehouse.webp',
    url: 'https://sweet-crumb-bakehouse.seltra.co/',
    line: 'Fresh bakes ordered online for pickup and delivery.',
  },
  {
    name: 'LORAE Beauty',
    category: 'Hair & Wigs',
    vertical: 'Beauty & Skincare',
    image: '/seltra/showcase-lorae-beauty.webp',
    url: 'https://lorae-beauty.seltra.co/',
    line: 'Wigs and hair care with Mobile Money checkout.',
  },
  {
    name: 'Sika Botanics',
    category: 'Skincare',
    vertical: 'Beauty & Skincare',
    image: '/seltra/showcase-sika-botanics.webp',
    url: 'https://sika-botanics.seltra.co/',
    line: 'Plant-based skincare, sold straight to customers.',
  },
  {
    name: 'Naya Skin',
    category: 'Skincare',
    vertical: 'Beauty & Skincare',
    image: '/seltra/showcase-naya-skin.webp',
    url: 'https://naya-skin.seltra.co/',
    line: 'A calm skincare shop with routines and bundles.',
  },
  {
    name: 'Munchr',
    category: 'Food delivery',
    vertical: 'Food & Drink',
    image: '/seltra/showcase-bolt-food.webp',
    url: 'https://bolt-food-clone-project.seltra.co/',
    line: 'Order from local kitchens and track delivery.',
  },
  {
    name: 'Marginalia',
    category: 'Reading journal',
    vertical: 'Digital & Services',
    image: '/seltra/showcase-marginalia.webp',
    url: 'https://act-as-world-project.seltra.co/',
    line: 'A reading journal with notes, shelves and quotes.',
  },
  {
    name: 'Adwoa’s Shea',
    category: 'Shea & body care',
    vertical: 'Beauty & Skincare',
    image: '/seltra/showcase-adwoas-shea.webp',
    url: 'https://adwoa-s-shea.seltra.co/',
    line: 'Handmade shea butter and black soap from Ghana.',
  },
  {
    name: 'Bloom & Brew',
    category: 'Café & flowers',
    vertical: 'Food & Drink',
    image: '/seltra/showcase-bloom-and-brew.webp',
    url: 'https://bloomnbrew.seltra.co/',
    line: 'Coffee, pastries and fresh flowers in one order.',
  },
  {
    name: 'Nexus Rig',
    category: 'Gaming gear',
    vertical: 'Electronics',
    image: '/seltra/showcase-gaming-store.webp',
    url: 'https://storefront-selling-gaming-project.seltra.co/',
    line: 'Consoles, PCs and accessories for gamers.',
  },
  {
    name: 'Vespera',
    category: 'Lighting',
    vertical: 'Home & Living',
    image: '/seltra/showcase-vespera.webp',
    url: 'https://vespera.seltra.co/',
    line: 'Designer lamps and lighting for the home.',
  },
  {
    name: 'TOV Grace',
    category: 'Farm produce',
    vertical: 'Farm & Wholesale',
    image: '/seltra/showcase-tov-grace.webp',
    url: 'https://act-as-experienced-project.seltra.co/',
    line: 'Farm produce sold in bulk to buyers and shops.',
  },
  {
    name: 'CashTrack',
    category: 'Personal finance',
    vertical: 'Digital & Services',
    image: '/seltra/showcase-cashtrack.webp',
    url: 'https://can-split-bills-project.seltra.co/',
    line: 'Split bills and track spending with friends.',
  },
]

/** The store's address without the protocol, e.g. "vespera.seltra.co". */
export function storeDomain(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '')
}

const VERTICAL_WORDS: Array<[BusinessVertical, RegExp]> = [
  ['Food & Drink', /\b(food|restaurant|kitchen|bakery|bake|cake|caf[eé]|coffee|juice|smoothie|drink|bar|grill|catering|chop|jollof|pizza|burger|snack|meal|delivery app)\b/i],
  ['Beauty & Skincare', /\b(beauty|skin|skincare|shea|soap|cosmetic|makeup|hair|wig|salon|spa|nail|barber|perfume|fragrance|body care|lotion)\b/i],
  ['Home & Living', /\b(home|decor|furniture|lighting|lamp|kitchenware|bedding|interior|garden|candle)\b/i],
  ['Electronics', /\b(electronic|gadget|phone|laptop|computer|gaming|console|tech store|accessor(y|ies))\b/i],
  ['Farm & Wholesale', /\b(farm|produce|agro|agric|wholesale|bulk|grocer(y|ies)|market)\b/i],
  ['Digital & Services', /\b(service|booking|bookings|appointment|reservation|tailor|tailoring|alteration|alterations|sewing|seamstress|tyre|tyres|tire|tires|mechanic|garage|car wash|auto repair|consult|course|class|journal|finance|budget|app|agency|studio|tutor|clinic)\b/i],
]

/** Files a store under a business type from the words that describe it. */
export function verticalFor(words: string): BusinessVertical {
  for (const [vertical, pattern] of VERTICAL_WORDS) if (pattern.test(words)) return vertical
  return 'More businesses'
}

/** A published store as the backend's public showcase route returns it. */
export type PublishedStore = {
  name: string
  url: string
  customDomain?: string | null
  image: string
  category: string | null
  keywords: string
}

/**
 * The hand-picked stores first, then every other live store a merchant has published, newest first.
 * A store already in the hand-picked list (same seltra.co address or own domain) is not repeated.
 */
export function mergeShowcase(curated: ShowcaseStore[], published: PublishedStore[]): ShowcaseStore[] {
  const keysOf = (url: string, customDomain?: string | null) =>
    [storeDomain(url), customDomain ? storeDomain(customDomain) : ''].filter(Boolean).map((key) => key.toLowerCase())
  const seen = new Set(curated.flatMap((store) => keysOf(store.url, store.customDomain)))
  const extra: ShowcaseStore[] = []
  for (const store of published) {
    if (!store?.url || !store.image || !store.name) continue
    const keys = keysOf(store.url, store.customDomain)
    if (keys.some((key) => seen.has(key))) continue
    keys.forEach((key) => seen.add(key))
    const vertical = verticalFor(`${store.category ?? ''} ${store.keywords ?? ''}`)
    extra.push({
      name: store.name,
      category: store.category || (vertical === 'More businesses' ? 'Online store' : vertical),
      vertical,
      image: store.image,
      url: store.url,
      ...(store.customDomain ? { customDomain: storeDomain(store.customDomain) } : {}),
      line: store.category ? `${store.category}, live on Seltra.` : 'Live on Seltra.',
    })
  }
  return [...curated, ...extra]
}
