import { test } from 'node:test'
import assert from 'node:assert/strict'
import { imageStepStatus, isBuilderJargon, planStream, shortNarration, versionTitle, type RawBlock } from './stream-model.ts'

const tool = (label: string, target?: string, state = 'finished'): RawBlock => ({ kind: 'tool', label, target, detail: target ? 'file body' : '', state })
const text = (content: string): RawBlock => ({ kind: 'text', content })
const asset = (n: number): RawBlock => ({ kind: 'asset', prompt: `brief ${n}`, path: `public/assets/p${n}.jpg`, state: 'finished' })

test('a phase becomes a muted past-tense line only once something follows it; the open group is the live status', () => {
  const running = planStream([text('Planning the store.'), tool('Read file', 'src/App.tsx'), tool('Wrote file', 'src/globals.css', 'pending')], { running: true })
  assert.deepEqual(running.items.map((item) => item.kind), ['narration'])
  assert.match(running.live ?? '', /colours and fonts/i)

  const next = planStream([tool('Read file', 'src/App.tsx'), text('Now your colours and the products.'), tool('Wrote file', 'src/globals.css', 'pending')], { running: true })
  assert.deepEqual(next.items.map((item) => item.kind), ['phase', 'narration'])
  assert.equal((next.items[0] as { label: string }).label, 'Looked at your store so far')
})

test('images are one bare grid followed by a created-imagery phase line', () => {
  const plan = planStream([text('Building your store now.'), asset(1), asset(2), asset(3), text('Now the pages.')], { running: true })
  assert.deepEqual(plan.items.map((item) => item.kind), ['narration', 'images', 'phase', 'narration'])
  assert.equal((plan.items[1] as { assets: unknown[] }).assets.length, 3)
  assert.equal((plan.items[2] as { label: string }).label, 'Created your visual assets')
})

test('the line under the images never says "Created" when images failed', () => {
  const failed = (n: number): RawBlock => ({ ...(asset(n) as Extract<RawBlock, { kind: 'asset' }>), state: 'failed' })
  const label = (blocks: RawBlock[]) => (planStream([...blocks, text('Now the pages.')], { running: true }).items.find((item) => item.kind === 'phase') as { label: string }).label
  assert.equal(label([failed(1), failed(2), failed(3)]), "Couldn't create your images")
  assert.equal(label([failed(1)]), "Couldn't create your image")
  assert.equal(label([asset(1), failed(2), asset(3)]), 'Created 2 of 3 images')
  assert.equal(label([asset(1), asset(2)]), 'Created your visual assets')
})

test('only one narration per phase, and tool noise never reaches the chat', () => {
  const plan = planStream([text('First.'), text('Second with no work between.'), tool('Wrote file', 'src/data/products.ts'), text('Next.')], { running: true })
  assert.deepEqual(plan.items.map((item) => item.kind), ['narration', 'phase', 'narration'])
  assert.equal((plan.items[0] as { text: string }).text, 'First.')
  assert.equal(JSON.stringify(plan).includes('products.ts') && plan.items.some((item) => item.kind === 'narration' && /products\.ts/.test((item as { text: string }).text)), false)
})

test('a finished run ends with the final message in full and no live status', () => {
  const closing = 'Your store is built, but card payments do not work yet.\n\nWhat\'s in the store:\n- **Shop:** twelve products.'
  const plan = planStream([tool('Wrote file', 'src/pages/Shop.tsx'), text('Looks good. Saving.'), tool('Edited file', 'src/pages/Shop.tsx'), text(closing)], { running: false })
  assert.equal(plan.live, null)
  const last = plan.items.at(-1) as { kind: string; text: string }
  assert.equal(last.kind, 'final')
  assert.equal(last.text, closing)
  assert.equal(plan.changedApp, true)
  assert.ok(plan.items.some((item) => item.kind === 'phase'))
})

test('waiting for plan approval is not a final message', () => {
  const plan = planStream([text('I will set up the blueprint.'), { kind: 'blueprint', blueprint: { appName: 'Adwoa' } }], { running: false, awaiting: true })
  assert.deepEqual(plan.items.map((item) => item.kind), ['narration', 'blueprint'])
})

test('identical consecutive rows merge with a count; quiet tools produce no row', () => {
  const plan = planStream([tool('Wrote file', 'src/data/a.ts'), tool('Wrote file', 'src/data/b.ts'), tool('Updated the plan'), text('Done.')], { running: true })
  const phase = plan.items[0] as { rows: Array<{ count: number }> }
  assert.equal(phase.rows.length, 1)
  assert.equal(phase.rows[0].count, 2)
})

test('failed work is shown, with its own error item', () => {
  const plan = planStream([{ kind: 'error', title: 'Core tool failed', content: 'boom' }], { running: false })
  assert.equal(plan.items[0].kind, 'error')
})

test('narration is one short plain sentence; the version title follows the spec', () => {
  assert.equal(shortNarration('**Now** the design system.\n\n- a\n- b'), 'Now the design system.')
  assert.ok(shortNarration('Sentence one is here. '.repeat(30)).length <= 241)
  assert.equal(versionTitle({ appName: 'Glow Circle', firstBuild: true, firstPhase: null }), 'Built Glow Circle')
  assert.equal(versionTitle({ firstBuild: false, firstPhase: 'Polished your store' }), 'Polished your store')
})

import { suggestionChips } from './stream-model.ts'

test('chips follow what the closing message says is still open, and publishing is always first', () => {
  const chips = suggestionChips('Card payments are not connected yet. Prices are made up. The newsletter is not saved yet.')
  assert.deepEqual(chips.map((chip) => chip.label), ['Publish your store', 'Connect payments', 'Set real prices', 'Save newsletter signups'])
  assert.equal(chips[0].kind, 'publish')
  assert.deepEqual(suggestionChips('All done.').map((chip) => chip.label), ['Publish your store', 'Change the look'])
})

test('a failed build offers nothing to publish', () => {
  assert.deepEqual(suggestionChips('The build stopped before any app code was written.', { failed: true }), [])
  assert.equal(suggestionChips('Your store is ready.')[0].label, 'Publish your store')
})

test('a progress line about the build internals is not shown to the merchant', () => {
  assert.equal(isBuilderJargon('Now the shell and design tokens.'), true)
  assert.equal(isBuilderJargon('Now the design system and data.'), true)
  assert.equal(isBuilderJargon('Setting up the router and components.'), true)
  assert.equal(isBuilderJargon("Next I'll add your products and the basket."), false)
  assert.equal(isBuilderJargon('Your photos are ready, now the shop page.'), false)
})

test('a round that ends on a jargon progress line does not show it as the reply', () => {
  const plan = planStream([text('Looking around first.'), tool('Read file', 'src/App.tsx'), text('Now the shell and design tokens.')], { running: false })
  assert.equal(plan.items.some((item) => item.kind === 'final'), false)
})

test('the status line counts the images in, then says what comes next', () => {
  const images = (states: string[]) => states.map((state) => ({ kind: 'asset' as const, prompt: 'p', path: 'public/assets/p.jpg', state }))
  assert.equal(imageStepStatus(images(['finished', 'pending', 'failed']), false), 'Creating your images (2 of 3 ready)')
  assert.equal(imageStepStatus(images(['finished', 'finished']), false), 'Images done. Now writing your store…')
  assert.equal(imageStepStatus(images(['finished']), true), null)
  assert.equal(imageStepStatus([], false), null)
})
