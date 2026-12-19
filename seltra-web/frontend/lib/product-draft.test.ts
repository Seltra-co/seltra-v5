import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addImage, addVariantValue, addVariantValues, draftFromProduct, draftProblem, draftToPayload, emptyDraft, makeMainImage,
  optionGroups, removeImage, removeOption, removeVariantValue, renameOption, isImageLink,
} from './product-draft.ts'

test('values are added to their option, keep it together, and ignore duplicates and blanks', () => {
  let v = addVariantValues([], 'Size', 'S, M, L')
  v = addVariantValue(v, 'Colour', 'Black')
  v = addVariantValue(v, 'size', 'XL')
  v = addVariantValue(v, 'Size', ' m ')
  v = addVariantValue(v, 'Size', '   ')
  assert.deepEqual(optionGroups(v), [{ name: 'Size', values: ['S', 'M', 'L', 'XL'] }, { name: 'Colour', values: ['Black'] }])
})

test('removing a value or an option, and renaming an option, leave the rest alone', () => {
  const v = addVariantValues(addVariantValues([], 'Size', 'S, M'), 'Colour', 'Red, Blue')
  assert.deepEqual(optionGroups(removeVariantValue(v, 'Size', 's')), [{ name: 'Size', values: ['M'] }, { name: 'Colour', values: ['Red', 'Blue'] }])
  assert.deepEqual(optionGroups(removeOption(v, 'Colour')), [{ name: 'Size', values: ['S', 'M'] }])
  assert.deepEqual(optionGroups(renameOption(v, 'Colour', 'Color')).map((g) => g.name), ['Size', 'Color'])
})

test('existing variants keep their own price, stock and sku when the form is saved', () => {
  const draft = draftFromProduct({ name: 'Trainer', price: '950', variants: [{ name: 'Size', value: '42', sku: 'TR-42', price: '960', quantity: 3 }, { name: 'Size', value: '43', quantity: 0 }] })
  const next = { ...draft, variants: addVariantValue(draft.variants, 'Size', '44') }
  const sent = draftToPayload(next, 'edit').variants as Array<Record<string, unknown>>
  assert.deepEqual(sent[0], { name: 'Size', value: '42', sku: 'TR-42', price: '960', quantity: 3 })
  assert.deepEqual(sent[1], { name: 'Size', value: '43', sku: null, price: null, quantity: 0 })
  assert.deepEqual(sent[2], { name: 'Size', value: '44', sku: null, price: null, quantity: null })
})

test('photos: the first is main, removing the main promotes the next, and a chosen one moves to the front', () => {
  let images = addImage(addImage(addImage([], 'https://a/1.jpg'), 'https://a/2.jpg'), 'https://a/3.jpg')
  assert.deepEqual(images.map((i) => i.isPrimary), [true, false, false])
  images = addImage(images, 'https://a/2.jpg')
  assert.equal(images.length, 3)
  assert.equal(removeImage(images, 0)[0].url, 'https://a/2.jpg')
  assert.equal(removeImage(images, 0)[0].isPrimary, true)
  const moved = makeMainImage(images, 2)
  assert.equal(moved[0].url, 'https://a/3.jpg')
  assert.deepEqual(moved.map((i) => i.isPrimary), [true, false, false])
})

test('only https links count as an image link', () => {
  assert.equal(isImageLink('https://cdn.example.com/a.jpg'), true)
  assert.equal(isImageLink('http://cdn.example.com/a.jpg'), false)
  assert.equal(isImageLink('javascript:alert(1)'), false)
  assert.equal(isImageLink('not a link'), false)
})

test('a draft is checked in plain words before it is sent', () => {
  const draft = { ...emptyDraft(), name: 'Tote', price: '450' }
  assert.equal(draftProblem(draft), null)
  assert.match(draftProblem({ ...draft, name: ' ' })!, /name/i)
  assert.match(draftProblem({ ...draft, price: '' })!, /price/i)
  assert.match(draftProblem({ ...draft, compareAtPrice: '300' })!, /higher/i)
  assert.match(draftProblem({ ...draft, trackInventory: true })!, /stock/i)
  assert.match(draftProblem({ ...draft, hasVariants: true })!, /value/i)
})

test('adding sends the photos and options, and leaves search text to Seltra', () => {
  const draft = { ...emptyDraft(), name: 'Tote', price: '450', images: addImage([], 'https://a/1.jpg'), hasVariants: true, variants: addVariantValues([], 'Size', 'S, M') }
  const body = draftToPayload(draft, 'add')
  assert.equal(body.currency, 'GHS')
  assert.equal((body.images as unknown[]).length, 1)
  assert.equal((body.variants as unknown[]).length, 2)
  assert.ok(!('seoTitle' in body))
  assert.ok(!('sku' in body))
})

test('saving an edit hands search text back to Seltra unless the merchant wrote their own', () => {
  const auto = draftFromProduct({ name: 'Tote', price: '1', seoTitle: 'Tote | Shop', seoDescription: 'x', seoCustom: false })
  assert.deepEqual([draftToPayload(auto, 'edit').seoTitle, draftToPayload(auto, 'edit').seoDescription], [null, null])
  const own = draftFromProduct({ name: 'Tote', price: '1', seoTitle: 'Handmade tote', seoDescription: 'Buy it', seoCustom: true })
  assert.equal(own.seoCustom, true)
  assert.deepEqual([draftToPayload(own, 'edit').seoTitle, draftToPayload(own, 'edit').seoDescription], ['Handmade tote', 'Buy it'])
})

test('turning options off removes them on save, and tracked stock sends a number', () => {
  const draft = draftFromProduct({ name: 'Tote', price: '1', trackInventory: true, quantity: 4, variants: [{ name: 'Size', value: 'S' }] })
  assert.equal(draft.hasVariants, true)
  const off = draftToPayload({ ...draft, hasVariants: false }, 'edit')
  assert.deepEqual(off.variants, [])
  assert.equal(off.quantity, 4)
})
