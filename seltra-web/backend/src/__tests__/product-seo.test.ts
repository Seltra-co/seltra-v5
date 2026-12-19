import { buildProductSeo, SEO_DESCRIPTION_MAX, SEO_TITLE_MAX } from '../store/product-seo'

describe('product SEO written from what the merchant entered', () => {
  it('names the product and the store in the title', () => {
    expect(buildProductSeo({ name: 'Accra Tote', storeName: 'Adwoa Leather' }).seoTitle).toBe('Accra Tote | Adwoa Leather')
  })

  it('drops the store name from the title when it would not fit, and never exceeds the limit', () => {
    const long = 'Handwoven Kente Cloth Stole with Hand-Stitched Gold Thread Border and Fringe'
    const { seoTitle } = buildProductSeo({ name: long, storeName: 'Kente House of Bonwire' })
    expect(seoTitle.length).toBeLessThanOrEqual(SEO_TITLE_MAX)
    expect(seoTitle).not.toContain('Bonwire')
    expect(seoTitle.endsWith('…')).toBe(true)
  })

  it('uses the description, strips markup, and adds where it is sold when it fits', () => {
    const { seoDescription } = buildProductSeo({ name: 'Shea Butter', description: '<p>Raw, unrefined **shea butter** from Tamale.</p>', storeName: 'Tamale Naturals' })
    expect(seoDescription).toBe('Raw, unrefined shea butter from Tamale. Order online from Tamale Naturals.')
  })

  it('keeps a long description under the limit, cut at a word', () => {
    const description = 'A soft and breathable everyday trainer made for long walks, short runs and everything in between. '.repeat(4)
    const { seoDescription } = buildProductSeo({ name: 'Trainer', description, storeName: 'Stryde' })
    expect(seoDescription.length).toBeLessThanOrEqual(SEO_DESCRIPTION_MAX)
    expect(seoDescription.endsWith('…')).toBe(true)
    expect(seoDescription).not.toMatch(/\s…$/)
  })

  it('writes a sentence from the name and category when there is no description', () => {
    expect(buildProductSeo({ name: 'Osu Wallet', category: 'Accessories', storeName: 'QA Leather Co' }).seoDescription).toBe('Osu Wallet – Accessories. Order online from QA Leather Co.')
  })

  it('still works with nothing but a name', () => {
    expect(buildProductSeo({ name: 'Belt' })).toEqual({ seoTitle: 'Belt', seoDescription: 'Belt. Order online.' })
  })

  it('gives the same answer every time', () => {
    const input = { name: 'Tote', description: 'Roomy.', category: 'Bags', storeName: 'Shop' }
    expect(buildProductSeo(input)).toEqual(buildProductSeo(input))
  })
})
