import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeShowcase, showcaseStores, verticalFor } from './showcase-stores'

test('a newly published store is added after the hand-picked ones, filed by what it sells', () => {
  const merged = mergeShowcase(showcaseStores, [
    { name: 'Adwoa Shea Co', url: 'https://adwoa-shea-co.seltra.co', image: 'https://img/1.webp', category: 'Skincare', keywords: 'shea butter black soap' },
    { name: 'Kofi Tech', url: 'https://shop.kofitech.com/', image: 'https://img/2.webp', category: null, keywords: 'laptops and phone accessories' },
  ])
  assert.equal(merged.length, showcaseStores.length + 2)
  assert.equal(merged.at(-2)?.vertical, 'Beauty & Skincare')
  assert.equal(merged.at(-1)?.vertical, 'Electronics')
  assert.equal(merged.at(-1)?.url, 'https://shop.kofitech.com/')
})

test('a store already in the list, or one without a picture, is not added', () => {
  const merged = mergeShowcase(showcaseStores, [
    { name: 'Munchr', url: 'https://bolt-food-clone-project.seltra.co', image: 'https://img/3.webp', category: null, keywords: 'food' },
    { name: 'No Picture', url: 'https://nopic.seltra.co', image: '', category: null, keywords: '' },
  ])
  assert.equal(merged.length, showcaseStores.length)
})

test('words that match nothing go under More businesses', () => {
  assert.equal(verticalFor('Kente weaving workshop'), 'More businesses')
  assert.equal(verticalFor('Jollof and grills'), 'Food & Drink')
})

test('a store with its own domain keeps its seltra.co address too, and is not repeated under either', () => {
  const merged = mergeShowcase(showcaseStores, [
    { name: 'Adwoa Shea Co', url: 'https://adwoa-shea-co.seltra.co/', customDomain: 'shop.adwoashea.com', image: 'https://img/1.webp', category: 'Skincare', keywords: '' },
    { name: 'Adwoa again', url: 'https://other.seltra.co/', customDomain: 'shop.adwoashea.com', image: 'https://img/2.webp', category: null, keywords: '' },
  ])
  assert.equal(merged.length, showcaseStores.length + 1)
  assert.equal(merged.at(-1)?.url, 'https://adwoa-shea-co.seltra.co/')
  assert.equal(merged.at(-1)?.customDomain, 'shop.adwoashea.com')
})

test('booking businesses are filed under services', () => {
  assert.equal(verticalFor('Tailoring and alterations'), 'Digital & Services')
  assert.equal(verticalFor('Tyre shop and mechanic'), 'Digital & Services')
})
