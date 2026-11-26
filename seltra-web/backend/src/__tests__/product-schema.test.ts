import { safeImageUrl, slugify, validateProduct } from '../store/product-schema'

const ok = (input: Record<string, unknown>, partial = false, existing?: any) => validateProduct(input, { partial, existing })
const fieldsOf = (fn: () => unknown) => { try { fn() } catch (e: any) { return e.getResponse().fields as Record<string, string> } throw new Error('expected validation failure') }

describe('validateProduct', () => {
  it('normalizes a minimal product', () => {
    expect(ok({ name: '  Shea Butter ', price: '45' })).toEqual({ name: 'Shea Butter', price: '45.00' })
  })

  it.each([
    [{ name: '', price: '10' }, 'name'],
    [{ name: 'x', price: '-1' }, 'price'],
    [{ name: 'x', price: '1e3' }, 'price'],
    [{ name: 'x', price: '99999999999' }, 'price'],
    [{ name: 'x', price: '10', currency: 'cedis' }, 'currency'],
    [{ name: 'x', price: '10', status: 'deleted' }, 'status'],
    [{ name: 'x', price: '10', quantity: -3 }, 'quantity'],
    [{ name: 'x', price: '10', sku: 'bad sku!' }, 'sku'],
    [{ name: 'x', price: '10', seoTitle: 'y'.repeat(71) }, 'seoTitle'],
    [{ name: 'x', price: '10', images: [{ url: 'javascript:alert(1)' }] }, 'images'],
    [{ name: 'x', price: '10', images: [{ url: 'http://evil.example/a.png' }] }, 'images'],
    [{ name: 'x', price: '10', variants: [{ name: 'Size', value: 'S' }, { name: 'size', value: 's' }] }, 'variants'],
    [{ name: 'x', price: '10', compareAtPrice: '5' }, 'compareAtPrice'],
    [{ name: 'x', price: '10', trackInventory: true }, 'quantity'],
  ])('rejects %j on %s', (input, field) => {
    expect(fieldsOf(() => ok(input as any))).toHaveProperty(field)
  })

  it('PATCH only validates supplied keys but still checks compare-at against the stored price', () => {
    expect(ok({ status: 'archived' }, true)).toEqual({ status: 'archived' })
    expect(fieldsOf(() => ok({ compareAtPrice: '20' }, true, { price: '30.00' }))).toHaveProperty('compareAtPrice')
    expect(ok({ compareAtPrice: '40' }, true, { price: '30.00' })).toEqual({ compareAtPrice: '40.00' })
  })

  it('makes exactly one image primary and keeps order', () => {
    const r = ok({ name: 'x', price: '1', images: [{ url: 'https://a.test/1.jpg' }, { url: 'https://a.test/2.jpg', isPrimary: true }, { url: 'https://a.test/3.jpg', isPrimary: true }] })
    expect(r.images!.map((i) => i.isPrimary)).toEqual([false, true, false])
    expect(ok({ name: 'x', price: '1', images: [{ url: 'https://a.test/1.jpg' }] }).images![0].isPrimary).toBe(true)
  })

  it('rounds money to 2 decimals', () => { expect(ok({ name: 'x', price: 12.345 }).price).toBe('12.35') })
})

describe('helpers', () => {
  it('slugify is stable, ASCII and bounded', () => {
    expect(slugify('Crème Brûlée — Large!')).toBe('creme-brulee-large')
    expect(slugify('!!!')).toBe('product')
    expect(slugify('a'.repeat(200)).length).toBeLessThanOrEqual(60)
  })
  it('safeImageUrl only allows https (and localhost http)', () => {
    expect(safeImageUrl('https://res.cloudinary.com/x.jpg')).toBeTruthy()
    expect(safeImageUrl('http://localhost:3000/a.png')).toBeTruthy()
    for (const bad of ['ftp://x/y', 'data:image/png;base64,AAA', 'not a url', 42]) expect(safeImageUrl(bad)).toBeNull()
  })
})
