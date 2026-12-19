const products: Array<{ id: string; name: string; slug: string | null }> = []
const created: Array<Record<string, any>> = []
jest.mock('../db', () => ({
  prisma: {
    product: { findMany: jest.fn(async () => products) },
    productImage: { create: jest.fn(async ({ data }: any) => { created.push(data); return data }) },
  },
}))

import { attachGeneratedProductPhoto, matchProductImage } from '../store/product-images'

const url = 'https://cdn.example.test/media/photo.jpg'

describe('photos made while the app is still being built', () => {
  beforeEach(() => {
    created.length = 0
    products.length = 0
    products.push(
      { id: 'p1', name: 'Red Velvet Cupcakes (Box of 6)', slug: 'red-velvet-cupcakes-box-of-6' },
      { id: 'p2', name: 'Meat Pie (Pack of 4)', slug: 'meat-pie-pack-of-4' },
      { id: 'p3', name: 'Celebration Cake', slug: 'celebration-cake' },
      { id: 'p4', name: 'Celebration Cake Pops', slug: 'celebration-cake-pops' },
    )
  })

  it('matches a photo to a product whose name has extra words after the photo name', () => {
    expect(matchProductImage({ name: 'Meat Pie (Pack of 4)', slug: 'meat-pie-pack-of-4' }, ['product-photo-for-meat-pie'])).toBe('product-photo-for-meat-pie')
    expect(matchProductImage({ name: 'Celebration Cake', slug: 'celebration-cake' }, ['product-photo-for-red-velvet-cupcakes'])).toBeNull()
  })

  it('attaches the photo to the one product it was made for', async () => {
    expect(await attachGeneratedProductPhoto('t1', 'product-photo-for-red-velvet-cupcakes', url)).toBe(true)
    expect(created).toEqual([{ productId: 'p1', url, isPrimary: true, alt: 'Red Velvet Cupcakes (Box of 6)' }])
  })

  it('gives "Celebration Cake" its own photo, not the one for "Celebration Cake Pops"', async () => {
    await attachGeneratedProductPhoto('t1', 'product-photo-for-celebration-cake', url)
    expect(created.map((row) => row.productId)).toEqual(['p3'])
  })

  it('ignores addresses that are not https, other slots, and photos with no product', async () => {
    expect(await attachGeneratedProductPhoto('t1', 'product-photo-for-meat-pie', 'http://x.test/a.jpg')).toBe(false)
    expect(await attachGeneratedProductPhoto('t1', 'hero', url)).toBe(false)
    expect(await attachGeneratedProductPhoto('t1', 'product-photo-for-lemonade', url)).toBe(false)
    expect(created).toHaveLength(0)
  })
})
