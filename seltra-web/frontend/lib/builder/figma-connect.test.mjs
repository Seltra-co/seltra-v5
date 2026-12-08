import assert from 'node:assert/strict'
import test from 'node:test'
import { FIGMA_CONTEXT_MARKER, FIGMA_DEFAULT_REQUEST, figmaDesignName, stripFigmaContext, withFigmaContext } from './figma-connect.ts'

const item = { fileName: 'Sika "Botanics"', sourceUrl: 'https://www.figma.com/design/abc', context: `${FIGMA_CONTEXT_MARKER} Rebuild faithfully.\n\n${JSON.stringify({ fileName: 'Sika "Botanics"' })}` }

test('a design sent without words reads as one short line naming it', () => {
  const sent = withFigmaContext('', item)
  assert.ok(sent.startsWith(FIGMA_DEFAULT_REQUEST))
  assert.equal(figmaDesignName(sent), 'Sika "Botanics"')
  assert.equal(stripFigmaContext(sent), 'Build my “Sika "Botanics"” design from Figma')
})

test('typed words are shown as typed, without the design data', () => {
  assert.equal(stripFigmaContext(withFigmaContext('Make the buttons green', item)), 'Make the buttons green')
})

test('ordinary messages are untouched, and a nameless reference still reads cleanly', () => {
  assert.equal(stripFigmaContext('Add a contact page'), 'Add a contact page')
  assert.equal(stripFigmaContext(`${FIGMA_CONTEXT_MARKER} no data`), 'Build my design from Figma')
})
