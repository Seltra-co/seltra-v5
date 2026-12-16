import { test } from 'node:test'
import assert from 'node:assert/strict'
import { questionnaireDraftKey } from './questionnaire-draft.ts'

test("one build's draft answers never reach another build's questions", () => {
  const images = [{ id: 'q2', question: 'Real photos or generated images?' }]
  const variants = [{ id: 'q2', question: 'Do your products have sizes or colours?' }]
  assert.notEqual(questionnaireDraftKey('pre-plan', images), questionnaireDraftKey('pre-plan', variants))
  // The same questions, reloaded mid-answer, find their draft again.
  assert.equal(questionnaireDraftKey('pre-plan', images), questionnaireDraftKey('pre-plan', [...images]))
})
