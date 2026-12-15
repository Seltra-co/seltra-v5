import assert from 'node:assert/strict'
import test from 'node:test'
import { blueprintPhotoSlots, composeImagePrompt, generateBlueprintPhotoAssets, generateBlueprintPhotoAssetsParallel, generationRetryDelayMs, isRetryableGenerationError } from './blueprint-assets.ts'

test('a credit refusal is not retried, a rate limit waits seconds before the next attempt', async () => {
  assert.equal(isRetryableGenerationError(new Error('OUT_OF_CREDITS: Your Seltra account has insufficient credits.')), false)
  assert.equal(isRetryableGenerationError(new Error('CREDIT_IDENTITY_REQUIRED: sign in again')), false)
  assert.equal(isRetryableGenerationError(new Error('RATE_LIMITED: slow down')), true)
  assert.equal(isRetryableGenerationError(new Error('image_providers_failed: upstream')), true)
  assert.equal(generationRetryDelayMs(new Error('RATE_LIMITED: slow down'), 0, 250), 2000)
  assert.equal(generationRetryDelayMs(new Error('RATE_LIMITED: slow down'), 1, 250), 4000)
  assert.equal(generationRetryDelayMs(new Error('image_providers_failed'), 1, 250), 500)

  let calls = 0
  const slots = [{ type: 'photo', description: 'hero photo', prompt: 'A shea butter jar' }]
  await generateBlueprintPhotoAssets(slots, {
    generate: async () => { calls += 1; throw new Error('OUT_OF_CREDITS: Your Seltra account has insufficient credits.') },
    saveGenerated: async () => 'public/assets/hero.jpg',
    retryDelayMs: 0,
  })
  assert.equal(calls, 1)
})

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

test('parallel build starts before any photo is generated and is handed the expected paths', async () => {
  const order = []
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const run = generateBlueprintPhotoAssetsParallel([{ type: 'photo', description: 'hero photo', prompt: 'A hero' }], {
    generate: async () => { order.push('generate-start'); await gate; return { path: 'public/assets/hero.jpg' } },
    saveGenerated: async (_slot, generated) => generated.path,
    retries: 0,
  }, async (expected) => {
    order.push('build-start')
    assert.equal(expected.length, 1)
    assert.equal(expected[0].path, 'public/assets/hero.jpg')
    assert.equal(expected[0].existsOnDisk, true)
    release()
    return 'built'
  })
  const outcome = await run
  assert.equal(outcome.result, 'built')
  assert.ok(order.indexOf('build-start') >= 0 && order.indexOf('generate-start') >= 0)
  assert.equal(outcome.assets[0].status, 'generated')
})

test('parallel build reports a photo that failed or was saved under another name', async () => {
  const outcome = await generateBlueprintPhotoAssetsParallel([
    { type: 'photo', description: 'hero photo', prompt: 'A hero' },
    { type: 'photo', description: 'soap photo', prompt: 'Soap' },
  ], {
    generate: async (slot) => { if (slot.slot.startsWith('soap')) throw new Error('boom'); return { path: 'public/assets/hero-photo.png' } },
    saveGenerated: async (_slot, generated) => generated.path,
    retries: 0,
  }, async () => 'built')
  assert.deepEqual(outcome.mismatched.map((item) => [item.slot, item.status]).sort(), [['hero', 'generated'], ['soap-photo', 'failed']])
})

test('long photo names are short and end on a whole word', () => {
  const [slot] = blueprintPhotoSlots([{ type: 'photo', description: 'Mission detail: cargo spacecraft approaching a space station over Earth', prompt: 'Cargo' }])
  assert.equal(slot.slot, 'mission-detail-cargo-spacecraft')
  assert.ok(slot.slot.length <= 40)
  const [short] = blueprintPhotoSlots([{ type: 'photo', description: 'soap photo', prompt: 'Soap' }])
  assert.equal(short.slot, 'soap-photo')
})
