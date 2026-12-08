import assert from 'node:assert/strict'
import test from 'node:test'
import { FIGMA_CONTEXT_MARKER, FIGMA_DEFAULT_REQUEST, figmaDesignContext, figmaDesignName, figmaProjectName, previewSliceCount, stripFigmaContext, withFigmaContext } from './figma-connect.ts'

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

test('a project from a design is named after the brand, else the tidied file name', () => {
  assert.equal(figmaProjectName('Legacy (Copy)', 'Travel Pulse'), 'Travel Pulse')
  assert.equal(figmaProjectName('Legacy (Copy)'), 'Legacy')
  assert.equal(figmaProjectName('Untitled'), '')
})

test('the builder gets the layout, the brand and every picture link', () => {
  const assets = Array.from({ length: 30 }, (_, n) => ({ name: `Image: p${n}`, sourceUrl: `https://figma-x.s3.amazonaws.com/${n}` }))
  const context = figmaDesignContext({ fileName: 'Legacy (Copy)', brandName: 'Travel Pulse', layout: 'Frame "Home"', assets })
  assert.ok(context.startsWith(FIGMA_CONTEXT_MARKER))
  assert.ok(context.includes('Frame "Home"') && context.includes('Image: p29'))
  assert.equal(figmaDesignName(context), 'Travel Pulse')
  assert.equal(stripFigmaContext(`Match it closely\n\n${context}`), 'Match it closely')
})

test('a tall page render is cut into readable pieces, within the attachment room', () => {
  assert.equal(previewSliceCount(1200, 5135, 3), 3)
  assert.equal(previewSliceCount(1200, 900, 3), 1)
  assert.equal(previewSliceCount(1200, 5135, 1), 1)
})
