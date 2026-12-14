import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The dashboard page returns early for every tab except Home. A hook declared below that return runs only on Home,
// so switching to any other tab crashes the whole page ("Rendered fewer hooks than expected").
test('the dashboard page declares no hook below its non-Home early return', () => {
  const source = readFileSync(fileURLToPath(new URL('../app/(dashboard)/dashboard/page.tsx', import.meta.url)), 'utf8')
  const lines = source.split('\n')
  const component = lines.findIndex((line) => line.startsWith('export default function DashboardPage('))
  const earlyReturn = lines.findIndex((line, index) => index > component && line.startsWith("  if (tab !== 'home') {"))
  assert.ok(component >= 0 && earlyReturn > component, 'DashboardPage and its early return were not found')
  const next = lines.findIndex((line, index) => index > earlyReturn && /^(export )?(function|const) [A-Z]/.test(line))
  const after = lines.slice(earlyReturn, next > 0 ? next : undefined)
  const hooks = after
    .map((line, index) => ({ line: earlyReturn + index + 1, text: line }))
    .filter(({ text }) => /^\s{2,4}(const [^=]+= )?use[A-Z]\w*\(/.test(text))
  assert.deepEqual(hooks, [], `hooks below the early return: ${hooks.map((h) => `line ${h.line}`).join(', ')}`)
})
