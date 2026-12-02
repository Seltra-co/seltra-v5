import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectAssistantStreamText, projectCoreConversationMessage } from './assistant-stream.ts'

test('lines inside tool markup are never filtered, so a reloaded message keeps its structure', () => {
  const file = '<dyad-write path="src/a.ts">\nimport x from "node_modules/x"\nconst preview = "preview ready"\nexport default 1\n</dyad-write>'
  const content = `Setting up the store.\n${file}\nNow the pages.\n<dyad-write path="src/b.ts">\nplaywright config\n</dyad-write>\nAll done.`
  const out = projectAssistantStreamText(content)
  assert.ok(out.includes('node_modules/x'))
  assert.ok(out.includes('playwright config'))
  assert.ok(out.includes('</dyad-write>\nNow the pages.'))
  assert.ok(out.endsWith('All done.'))
})

test('plain-text chatter outside markup is still removed', () => {
  const out = projectAssistantStreamText('Your store is built.\nThe preview ready banner shows.\nPlaywright could not start.\nNothing else.')
  assert.equal(out, 'Your store is built.\nNothing else.')
})

test('the planning instruction ahead of the first prompt is hidden from the merchant', () => {
  const stored = 'This app still needs its initial blueprint. Make planning_questionnaire your first tool call. Do not write files until the user approves the blueprint.\n\nBuild "Trotro Rush", a canvas game.'
  assert.equal(projectCoreConversationMessage('user', stored), 'Build "Trotro Rush", a canvas game.')
})
