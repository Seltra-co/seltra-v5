// Turns a design direction (a structured spec, never HTML) into what the preview draws: colours made readable,
// font stacks from the allow-list, spacing from density, and each home-page section filled with the merchant's
// real content where it exists. Pure: the React component only paints this model.

export type SectionKind =
  | 'hero-editorial' | 'hero-split' | 'hero-offer' | 'category-strip' | 'product-grid' | 'product-carousel'
  | 'promo-banner' | 'story' | 'testimonials' | 'menu-list' | 'booking-cta' | 'faq' | 'footer'

export type DesignDirection = {
  id: string
  version: number
  name: string
  rationale: string
  layout: string
  navigation: string
  palette: { background: string; surface: string; text: string; primary: string; accent: string }
  typography: { display: string; body: string }
  density: 'airy' | 'balanced' | 'compact'
  imagery: 'full-bleed photo' | 'product cutouts' | 'illustration' | 'minimal'
  sections: Array<{ kind: SectionKind; note?: string }>
  copy?: DirectionCopy
  superseded?: boolean
}

/** The direction's own words for its home page (written by the model, in the store's voice). */
export type DirectionCopy = {
  /** The shop's name as the merchant gave it in the conversation. */
  storeName?: string
  headline: string
  subhead?: string
  cta?: string
  products: Array<{ name: string; price?: string }>
  categories: string[]
  story?: string
  photoQuery?: string
}

/** A real photograph (hotlinked, with credit) for the preview. */
export type PreviewPhoto = { url: string; thumbUrl: string; alt: string; credit: string; creditUrl?: string; color?: string }

export type MerchantContent = {
  storeName: string
  tagline?: string
  products?: Array<{ name: string; price?: string; imageUrl?: string }>
  categories?: string[]
  heroImageUrl?: string
  /** Photos found for this direction's mood; used wherever the merchant has no picture of their own. */
  photos?: PreviewPhoto[]
}

const SERIF = new Set(['Playfair Display', 'Cormorant Garamond', 'Fraunces', 'Lora', 'Libre Baskerville', 'DM Serif Display'])
const FONTS = new Set([
  'Inter', 'Manrope', 'DM Sans', 'Work Sans', 'Poppins', 'Outfit', 'Plus Jakarta Sans', 'Space Grotesk',
  'Playfair Display', 'Cormorant Garamond', 'Fraunces', 'Lora', 'Libre Baskerville', 'DM Serif Display',
  'Archivo', 'Syne', 'Bricolage Grotesque', 'IBM Plex Sans', 'Nunito', 'Rubik',
])
const HEX = /^#[0-9a-fA-F]{6}$/

export function fontStack(name: string): string {
  const family = FONTS.has(name) ? `"${name}", ` : ''
  return family + (SERIF.has(name) ? 'Georgia, "Times New Roman", serif' : 'system-ui, -apple-system, "Segoe UI", sans-serif')
}

/** One stylesheet link for both fonts, only for allow-listed families (nothing else is ever requested). */
export function fontHref(direction: Pick<DesignDirection, 'typography'>): string | undefined {
  const families = [...new Set([direction.typography.display, direction.typography.body])].filter((f) => FONTS.has(f))
  if (!families.length) return undefined
  const query = families.map((f) => `family=${f.replace(/ /g, '+')}:wght@400;600;700`).join('&')
  return `https://fonts.googleapis.com/css2?${query}&display=swap`
}

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

/** The colour to write on `background`: the spec's own when readable (WCAG AA 4.5:1), else black or white. */
export function readableOn(background: string, preferred: string): string {
  if (HEX.test(preferred) && contrast(background, preferred) >= 4.5) return preferred.toUpperCase()
  return contrast(background, '#000000') >= contrast(background, '#FFFFFF') ? '#111111' : '#FFFFFF'
}

export type PreviewBlock =
  | { kind: 'hero'; variant: 'editorial' | 'split' | 'offer'; eyebrow: string; title: string; subtitle: string; cta: string; imageUrl?: string }
  | { kind: 'categories'; items: Array<{ name: string; imageUrl?: string }> }
  | { kind: 'products'; variant: 'grid' | 'carousel' | 'menu'; title: string; items: Array<{ name: string; price?: string; imageUrl?: string; tag?: string }> }
  | { kind: 'banner'; text: string }
  | { kind: 'story'; title: string; text: string; imageUrl?: string }
  | { kind: 'testimonials'; quotes: Array<{ text: string; name: string }> }
  | { kind: 'booking'; text: string; cta: string; imageUrl?: string }
  | { kind: 'faq'; questions: string[] }
  | { kind: 'footer'; storeName: string; columns: Array<{ title: string; links: string[] }> }

export type PreviewModel = {
  directionId: string
  storeName: string
  announcement?: string
  colours: { background: string; surface: string; text: string; textOnSurface: string; primary: string; onPrimary: string; accent: string; onAccent: string }
  fonts: { display: string; body: string; href?: string }
  spacing: { section: number; gap: number; radius: number }
  imagery: DesignDirection['imagery']
  nav: { items: string[]; placement: 'top' | 'bottom' | 'side' }
  blocks: PreviewBlock[]
  credits: Array<{ credit: string; creditUrl?: string }>
}

const SPACING = { airy: { section: 72, gap: 22, radius: 14 }, balanced: { section: 52, gap: 16, radius: 10 }, compact: { section: 32, gap: 12, radius: 6 } } as const

const SAMPLE_PRODUCTS = ['Signature piece', 'Best seller', 'New arrival', 'Gift set', 'Limited edition', 'Everyday classic']
const SAMPLE_PRICES = ['GH₵ 180', 'GH₵ 245', 'GH₵ 95', 'GH₵ 320', 'GH₵ 450', 'GH₵ 130']

const LAYOUT_WORDS = /\b(logo|left|right|centre|center|centred|centered|aligned|icons?|sidebar|header|footer|hamburger|drawer|sticky|collapses?|links?|bar|menu|nav|navigation|mobile|desktop|top|bottom|rail|count|item)\b/i

function navFrom(text: string): PreviewModel['nav'] {
  const lower = text.toLowerCase()
  // "logo left" or "cart right" describe a top bar, not a side menu; only a real sidebar or rail is one.
  const placement = /\bbottom\b|tab bar/.test(lower) ? 'bottom' : /\b(sidebar|side menu|side nav|side rail|rail|left column|left menu)\b/.test(lower) ? 'side' : 'top'
  // A listed set wins: "category links (Shea Butter, Black Soap, Oils) centre" → those links.
  const listed = [...text.matchAll(/\(([^()]*[,·|][^()]*)\)/g)].map((match) => match[1])[0]
  // Otherwise "Top bar: Shop, Story, Cart" or "Top bar with Shop, Our story and Cart" → the named items.
  const named = listed ?? (text.split(/[:]/).slice(1).join(':') || text.replace(/^.*?\bwith\b/i, ''))
  const items = named
    .split(/,|·|\band\b|\||\/|;/i)
    .map((part) => part.replace(/[.()]/g, '').replace(/^\s*(the|a|an|plus)\s+/i, '').trim())
    .filter((part) => part && part.length <= 18 && !LAYOUT_WORDS.test(part))
    .slice(0, 5)
  return { items: items.length >= 2 ? items : ['Shop', 'About', 'Cart'], placement }
}

/**
 * The render model for one direction and the merchant's content. Words come from the merchant first, then the
 * direction's own copy, then neutral placeholders; pictures from the merchant first, then the found photos.
 * Unknown sections are skipped, never invented.
 */
export function previewModel(direction: DesignDirection, content: MerchantContent): PreviewModel {
  const p = direction.palette
  const copy = direction.copy
  // The name the merchant gave the shop in the conversation beats the store record, which may still hold a project name.
  const name = copy?.storeName?.trim() || content.storeName.trim() || 'Your store'
  const photos = (content.photos ?? []).filter((ph) => /^https:\/\//.test(ph.url))
  const used = new Set<number>()
  // Slot n always gets the same photo, so a section keeps its picture between renders.
  const photoAt = (slot: number): string | undefined => {
    if (!photos.length) return undefined
    const index = slot % photos.length
    used.add(index)
    return slot < 2 ? photos[index].url : photos[index].thumbUrl
  }
  const merchantProducts = content.products?.length ? content.products : undefined
  const products = ((merchantProducts ?? (copy?.products.length ? copy.products : SAMPLE_PRODUCTS.map((n, i) => ({ name: n, price: SAMPLE_PRICES[i] })))) as Array<{ name: string; price?: string; imageUrl?: string }>)
    .slice(0, 8)
    .map((item, i) => ({ ...item, imageUrl: item.imageUrl || photoAt(2 + i), ...(i === 0 ? { tag: 'Best seller' } : i === 2 ? { tag: 'New' } : {}) }))
  const categoryNames = (content.categories?.length ? content.categories : copy?.categories.length ? copy.categories : ['New in', 'Best sellers', 'Gifts', 'Sale']).slice(0, 5)
  const categories = categoryNames.map((n, i) => ({ name: n, imageUrl: photoAt(i + 4) }))
  const heroImage = content.heroImageUrl || photoAt(0)
  const blocks: PreviewBlock[] = []
  let promo: string | undefined
  for (const section of direction.sections) {
    switch (section.kind) {
      case 'hero-editorial':
      case 'hero-split':
      case 'hero-offer':
        blocks.push({
          kind: 'hero',
          variant: section.kind === 'hero-editorial' ? 'editorial' : section.kind === 'hero-split' ? 'split' : 'offer',
          eyebrow: section.kind === 'hero-offer' ? 'Limited time' : categoryNames[0] ?? 'New in',
          title: copy?.headline || (section.kind === 'hero-offer' ? `${name}: this week's offer` : name),
          subtitle: copy?.subhead || content.tagline || section.note || 'Made for you, delivered with care.',
          cta: copy?.cta || (section.kind === 'hero-offer' ? 'Shop the offer' : 'Shop now'),
          ...(heroImage ? { imageUrl: heroImage } : {}),
        })
        break
      case 'category-strip':
        blocks.push({ kind: 'categories', items: categories })
        break
      case 'product-grid':
      case 'product-carousel':
      case 'menu-list':
        blocks.push({
          kind: 'products',
          variant: section.kind === 'product-grid' ? 'grid' : section.kind === 'product-carousel' ? 'carousel' : 'menu',
          title: section.kind === 'menu-list' ? 'Price list' : section.kind === 'product-carousel' ? 'New this week' : 'Shop the collection',
          items: products,
        })
        break
      case 'promo-banner':
        promo = section.note || 'Free delivery in Accra on orders this week'
        blocks.push({ kind: 'banner', text: promo })
        break
      case 'story':
        blocks.push({ kind: 'story', title: `About ${name}`, text: copy?.story || section.note || 'The people, the craft and the care behind every order.', ...(photoAt(1) ? { imageUrl: photoAt(1) } : {}) })
        break
      case 'testimonials':
        blocks.push({ kind: 'testimonials', quotes: [{ text: 'Beautiful quality and it arrived the next day.', name: 'Ama, Accra' }, { text: 'My new favourite shop. Paying with MoMo was easy.', name: 'Kwame, Kumasi' }, { text: 'Exactly like the photos. I will order again.', name: 'Efua, Takoradi' }] })
        break
      case 'booking-cta':
        blocks.push({ kind: 'booking', text: section.note || 'Book a time that suits you', cta: 'Book now', ...(photoAt(1) ? { imageUrl: photoAt(1) } : {}) })
        break
      case 'faq':
        blocks.push({ kind: 'faq', questions: ['How long is delivery?', 'Can I pay with mobile money?', 'What is your returns policy?'] })
        break
      case 'footer':
        blocks.push({
          kind: 'footer',
          storeName: name,
          columns: [
            { title: 'Shop', links: categoryNames.slice(0, 4) },
            { title: 'Help', links: ['Delivery', 'Returns', 'Track my order', 'Contact us'] },
            { title: name, links: ['Our story', 'Instagram', 'WhatsApp'] },
          ],
        })
        break
      default:
        break
    }
  }
  return {
    directionId: direction.id,
    storeName: name,
    announcement: promo ? undefined : 'Pay with Mobile Money · Delivery across Ghana',
    colours: {
      background: p.background,
      surface: p.surface,
      text: readableOn(p.background, p.text),
      textOnSurface: readableOn(p.surface, p.text),
      primary: p.primary,
      onPrimary: readableOn(p.primary, p.background),
      accent: p.accent,
      onAccent: readableOn(p.accent, p.text),
    },
    fonts: { display: fontStack(direction.typography.display), body: fontStack(direction.typography.body), href: fontHref(direction) },
    spacing: { ...SPACING[direction.density] },
    imagery: direction.imagery,
    nav: navFrom(direction.navigation),
    blocks,
    credits: [...used].sort((a, b) => a - b).map((i) => ({ credit: photos[i].credit, ...(photos[i].creditUrl ? { creditUrl: photos[i].creditUrl } : {}) })),
  }
}

/** The photo search for a direction: its own query, else words from the store and the direction's name. */
export function photoQueryFor(direction: Pick<DesignDirection, 'copy' | 'name'>, storeName: string): string {
  const own = direction.copy?.photoQuery?.trim()
  if (own) return own
  return `${storeName} ${direction.name}`.replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
}
