import assert from 'node:assert/strict'
import test from 'node:test'
import { composeImagePrompt, generateBlueprintPhotoAssets } from './blueprint-assets.ts'

test('image prompt is below the engine limit, has one slot aspect, and omits questionnaire and project brief', () => {
  const prompt = composeImagePrompt({ slot: 'hero', visualBrief: 'A premium leather bag', brand: 'Seltra', palette: 'deep green', artDirection: 'editorial', aspect: '4:3' })
  assert.ok(prompt.length <= 1900)
  assert.match(prompt, /4:3 aspect ratio/)
  assert.equal((prompt.match(/aspect ratio/g) ?? []).length, 1)
  assert.match(prompt, /No text, lettering, logos, labels, or watermarks/)
  assert.doesNotMatch(prompt, /questionnaire|Project brief|conversion path/i)
  assert.ok(composeImagePrompt({ slot: 'trust-badge', visualBrief: 'x'.repeat(3000) }).length <= 1900)
})

test('asset fallback emits one terminal failure callback after generation and stock fail', async () => {
  const transitions = []
  const failures = []
  const result = await generateBlueprintPhotoAssets([{ type: 'photo', description: 'hero photo', prompt: 'A hero' }], {
    generate: async () => { throw new Error('generation failed') },
    saveGenerated: async () => 'public/assets/hero.png',
    fallback: async () => { throw new Error('stock failed') },
    saveFallback: async () => 'public/assets/hero.png',
    onTransition: (_slot, state) => transitions.push(state),
    onFailure: (...args) => failures.push(args),
    retries: 0,
  })
  assert.equal(result[0].status, 'failed')
  assert.deepEqual(transitions, ['generating', 'failed'])
  assert.deepEqual(failures, [])
})
