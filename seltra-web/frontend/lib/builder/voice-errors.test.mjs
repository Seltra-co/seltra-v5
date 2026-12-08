import assert from 'node:assert/strict'
import test from 'node:test'
import { voiceErrorMessage } from './voice-errors.ts'

test('permission denied, silence and network loss are explained', () => {
  assert.match(voiceErrorMessage('not-allowed'), /Allow microphone access/)
  assert.match(voiceErrorMessage('no-speech'), /did not hear/)
  assert.match(voiceErrorMessage('network'), /connection dropped/)
  assert.equal(voiceErrorMessage('aborted'), null)
  assert.equal(voiceErrorMessage('Daily voice limit reached.'), 'Daily voice limit reached.')
})
