import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chosenStoreNameFrom, slugifyStoreName } from './store-name.ts'

test('the signed-up name is kept unless the merchant says otherwise', () => {
  assert.equal(chosenStoreNameFrom({ store_name: 'Yes, use Nkuto Naturals' }, 'Nkuto Naturals'), 'Nkuto Naturals')
  assert.equal(chosenStoreNameFrom({}, 'Nkuto Naturals'), 'Nkuto Naturals')
  assert.equal(chosenStoreNameFrom({ store_name: 'No, I want a different name', store_name_custom: ' Shea & Co ' }, 'Nkuto Naturals'), 'Shea & Co')
})

test('choosing a different name without typing one leaves it to Seltra', () => {
  assert.equal(chosenStoreNameFrom({ store_name: 'No, I want a different name' }, 'Nkuto Naturals'), '')
})

test('a name becomes a clean web address', () => {
  assert.equal(slugifyStoreName('Nkuto Naturals'), 'nkuto-naturals')
  assert.equal(slugifyStoreName('  Café & Crème!! '), 'cafe-creme')
  assert.equal(slugifyStoreName('!!'), '')
})
