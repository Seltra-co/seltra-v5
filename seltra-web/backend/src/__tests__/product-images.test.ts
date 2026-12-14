import { matchProductImage, slugOf } from '../store/product-images'

describe('product photos', () => {
  const files = ['/assets/hero.jpg', '/assets/product-photo-raw-shea-butter-250g.jpg', '/assets/product-photo-raw-shea-butter-500g.jpg', '/assets/product-photo-shea-black-soap-gift-set.jpg', '/assets/our-story-page-shea-nuts-drying.jpg']

  it('matches each product to its own photo, not a similar one', () => {
    expect(matchProductImage({ name: 'Raw Shea Butter 250g' }, files)).toBe('/assets/product-photo-raw-shea-butter-250g.jpg')
    expect(matchProductImage({ name: 'Raw Shea Butter 500g' }, files)).toBe('/assets/product-photo-raw-shea-butter-500g.jpg')
    expect(matchProductImage({ name: 'Shea & Black Soap Gift Set' }, files)).toBe('/assets/product-photo-shea-black-soap-gift-set.jpg')
  })

  it('gives nothing when no photo matches', () => {
    expect(matchProductImage({ name: 'Baobab Body Oil 100ml' }, files)).toBeNull()
    expect(slugOf('Shea & Black Soap Gift Set')).toBe('shea-black-soap-gift-set')
  })
})
