import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { classifyToolBlock, toPastTense } from './merchant-view.ts'
import { buildMerchantView, classifyActivity, classifyPath, foldPlanSteps, shortStepTitle, PHASE_ORDER } from './merchant-view.ts'

const parse = (payload) => {
  if (typeof payload !== 'string') return payload ?? {}
  try { return JSON.parse(payload) } catch { return {} }
}
const fixture = JSON.parse(readFileSync(new URL('../../fixtures/run-886a3fb3.json', import.meta.url), 'utf8'))
  .map((event) => ({ ...event, payload: parse(event.payload) }))

let seq = 0
const rec = (type, payload = {}, extra = {}) => ({ seq: ++seq, ts: new Date(1_800_000_000_000 + seq * 1000).toISOString(), type, payload, ...extra })
const reset = () => { seq = 0 }
const todos = (list) => rec('step.progress', { todos: list.map(([id, status, content]) => ({ id, status, content })) })
const write = (path) => rec('file.written', { path })

test('real recorded run: reached verification (it recorded verify phases after approval), plan stable, images grouped, preview failure is not "ready"', () => {
  const view = buildMerchantView(fixture, { status: 'finished_with_issues', active: false, silentSeconds: 600 })
  assert.equal(view.phase, 'verifying')
  // Starting a plan step after approval is what moves Preparing to Building when no file was written yet.
  const early = buildMerchantView(fixture.filter((event) => ['blueprint.approved', 'step.progress', 'run.started', 'blueprint.ready'].includes(event.type)), { status: 'running', active: true })
  assert.equal(early.phase, 'building')
  assert.notEqual(view.phase, 'ready')
  assert.equal(view.state, 'stopped')
  assert.equal(view.plan.total, 8)
  assert.equal(view.plan.done, 0)
  assert.equal(view.plan.currentId, 'shell')
  assert.deepEqual(view.assets, { total: 3, ready: 3, failedAttempts: 1 })
  assert.equal(view.technical.imageAttempts, 18)
  assert.equal(view.technical.retries, 8)
  assert.equal(view.preview.state, 'failed')
  // The raw history is untouched by the view.
  assert.equal(fixture.length, 50)
})

test('the recorded `phase` field flips around in real runs; the visible phase never moves backward', () => {
  reset()
  const events = [
    rec('run.started', {}, { phase: 'understand' }),
    rec('questionnaire.answered', { question: 'q', answer: 'a' }, { phase: 'preparing' }),
    rec('blueprint.ready', { appName: 'Acme' }, { phase: 'analyze' }),
    rec('blueprint.approved', {}, { phase: 'preparing' }),
    write('src/App.tsx'),
    rec('tool.finished', { name: 'read_file', target: 'src/x.ts' }, { phase: 'analyze' }),
    rec('tool.finished', { name: 'read_file' }, { phase: 'preparing' }),
    rec('build.result', { executed: true, exitCode: 0 }, { phase: 'build' }),
    rec('tool.finished', { name: 'read_file' }, { phase: 'preparing' }),
  ]
  let highest = -1
  for (let n = 1; n <= events.length; n++) {
    const view = buildMerchantView(events.slice(0, n), { status: 'running', active: true })
    const index = PHASE_ORDER.indexOf(view.phase)
    assert.ok(index >= highest, `phase moved backward at event ${n}: ${view.phase}`)
    highest = index
  }
  assert.equal(highest, PHASE_ORDER.indexOf('verifying'))
})

test('only the reached phase is active; earlier ones are completed and later ones pending', () => {
  reset()
  const view = buildMerchantView([
    rec('run.started'), rec('blueprint.ready', { appName: 'Acme' }), rec('blueprint.approved'), write('src/pages/Home.tsx'),
  ], { status: 'running', active: true })
  assert.deepEqual(view.phases.map((p) => p.status), ['completed', 'completed', 'completed', 'active', 'pending', 'pending', 'pending'])
  assert.equal(view.phases.filter((p) => p.status === 'active').length, 1)
})

test('approval is a gate: planning stays current, nothing is presented as building', () => {
  reset()
  const view = buildMerchantView([
    rec('run.started'), rec('questionnaire.answered', {}), rec('blueprint.ready', { appName: 'Acme' }),
    rec('run.waiting_for_user', { reason: 'blueprint_approval' }),
  ], { status: 'waiting_for_user', active: false })
  assert.equal(view.gate, 'approval')
  assert.equal(view.state, 'waiting')
  assert.equal(view.phase, 'planning')
  assert.equal(view.current.title, 'Waiting for your approval')
})

test('file operations are grouped into merchant activities, never listed per file', () => {
  reset()
  const records = [rec('run.started'), rec('blueprint.ready', { appName: 'Acme' }), rec('blueprint.approved')]
  for (let i = 0; i < 30; i++) records.push(write(`src/components/home/Section${i}.tsx`))
  const view = buildMerchantView(records, { status: 'running', active: true })
  assert.equal(view.technical.fileOperations, 30)
  assert.equal(view.current.title, 'Creating application components')
  assert.ok(!JSON.stringify(view).includes('Section1.tsx'), 'raw file names must stay in Technical activity')
  assert.equal(classifyPath('src/lib/store/cart.ts'), 'Setting up checkout and shopping')
  assert.equal(classifyPath('src/data/services.ts'), 'Building your catalog')
  assert.equal(classifyPath('src/globals.css'), 'Establishing your design system')
  assert.equal(classifyPath('src/pages/Account.tsx'), 'Building customer accounts')
  assert.equal(classifyPath('src/pages/Contact.tsx'), 'Building forms and contact flows')
  assert.equal(classifyPath('src/components/layout/SiteHeader.tsx'), 'Building navigation and shared components')
  assert.equal(classifyPath('src/pages/Home.tsx'), 'Setting up application pages')
  assert.equal(classifyActivity({ seq: 1, ts: '', type: 'tool.finished', payload: { name: 'read_file' } }), 'Understanding the existing project')
  assert.equal(classifyActivity({ seq: 1, ts: '', type: 'tool.finished', payload: { name: 'search_replace' } }), 'Refining application components')
  assert.equal(classifyActivity({ seq: 1, ts: '', type: 'tool.finished', payload: { name: 'update_todos' } }), null)
})

test('the current activity is the active plan step, framed by what is being done', () => {
  reset()
  const view = buildMerchantView([
    rec('run.started'), rec('blueprint.ready', { appName: 'Acme' }), rec('blueprint.approved'),
    todos([['shell', 'completed', 'Create the shell: App.tsx, router'], ['cart', 'in_progress', 'Implement cart: context, drawer, totals'], ['qa', 'pending', 'Verify all routes']]),
    write('src/lib/cart.ts'),
  ], { status: 'running', active: true })
  assert.deepEqual(view.current, { title: 'Implement cart', detail: 'Setting up checkout and shopping' })
  assert.equal(view.subhead, 'Building your application · Step 2 of 3')
  assert.equal(view.headline, 'Building Acme')
  assert.equal(view.plan.done, 1)
})

test('plan progress is derived only from step states: completed stays completed, failure shows, writes do not complete steps', () => {
  reset()
  const first = todos([['a', 'completed', 'One'], ['b', 'in_progress', 'Two']])
  const later = todos([['a', 'pending', 'One'], ['b', 'in_progress', 'Two']])
  assert.equal(foldPlanSteps([first, later]).find((s) => s.id === 'a').status, 'completed')
  const failed = todos([['a', 'failed', 'One'], ['b', 'in_progress', 'Two']])
  assert.equal(foldPlanSteps([first, failed]).find((s) => s.id === 'a').status, 'failed')
  // Writing files never marks a step complete by itself.
  const view = buildMerchantView([first, write('a.ts'), write('b.ts'), write('c.ts')], { status: 'running', active: true })
  assert.equal(view.plan.done, 1)
  assert.equal(view.plan.currentId, 'b')
  // Duplicated progress events do not change the plan.
  assert.deepEqual(foldPlanSteps([first, first, first]), foldPlanSteps([first]))
})

test('image generation is one grouped activity; attempts and retries never become extra rows', () => {
  reset()
  const records = [rec('run.started'), rec('blueprint.ready', { appName: 'Acme' }), rec('blueprint.approved')]
  for (let i = 0; i < 5; i++) records.push(rec('asset.updated', { slot: `s${i}`, state: 'pending' }))
  for (let i = 0; i < 3; i++) records.push(rec('asset.generated', { slot: `s${i}` }))
  for (let i = 0; i < 12; i++) records.push(rec('image.generation', { status: i % 4 === 0 ? 'failed' : 'ok' }))
  const view = buildMerchantView(records, { status: 'running', active: true })
  assert.deepEqual(view.assets, { total: 5, ready: 3, failedAttempts: 3 })
  assert.equal(view.technical.imageAttempts, 12)
  assert.equal(view.current.title, 'Creating your visual assets')
})

test('early phases show no second line that repeats the header; image count lives in the one current activity', () => {
  reset()
  const understanding = buildMerchantView([rec('run.started'), rec('questionnaire.requested', {})], { status: 'running', active: true })
  assert.equal(understanding.phase, 'understanding')
  assert.equal(understanding.current, null)
  const planning = buildMerchantView([rec('run.started'), rec('blueprint.ready', { appName: 'Acme' })], { status: 'running', active: true })
  assert.equal(planning.phase, 'planning')
  assert.equal(planning.current, null)
  const preparing = buildMerchantView([
    rec('run.started'), rec('blueprint.ready', { appName: 'Acme' }), rec('blueprint.approved'),
    rec('asset.updated', { slot: 'a', state: 'pending' }), rec('asset.updated', { slot: 'b', state: 'pending' }), rec('asset.generated', { slot: 'a' }), rec('image.generation', {}),
  ], { status: 'running', active: true })
  assert.deepEqual(preparing.current, { title: 'Creating your visual assets', detail: '1 of 2 ready' })
})

test('finished work becomes dim past-tense lines in order; the active step is the current line, not history', () => {
  reset()
  const records = [
    rec('run.started'), rec('blueprint.ready', { appName: 'Acme' }), rec('blueprint.approved'),
    rec('tool.finished', { name: 'read_file', target: 'src/App.tsx' }),
    write('src/globals.css'), write('src/globals.css'),
    write('src/data/services.ts'),
    write('src/lib/cart.ts'),
  ]
  const view = buildMerchantView(records, { status: 'running', active: true })
  assert.deepEqual(view.history, [
    'Understood your business', 'Planned Acme',
    'Reviewed the existing project', 'Established your design system', 'Built your catalog',
  ])
  assert.equal(view.current.title, 'Setting up checkout and shopping')
  // Same activity repeated later does not duplicate a history line.
  const again = buildMerchantView([...records, write('src/data/more.ts'), write('src/globals.css'), write('src/data/x.ts')], { status: 'running', active: true })
  assert.equal(new Set(again.history).size, again.history.length)
  // Quiet tools never create lines; a finished run keeps every step, including the last.
  const done = buildMerchantView([...records, rec('tool.finished', { name: 'update_todos' }), rec('preview.ready', {})], { status: 'completed', active: false })
  assert.ok(done.history.includes('Set up checkout and shopping'))
  assert.ok(!done.history.some((line) => /todo|update/i.test(line)))
})

test('thread tool rows become one merchant line each, in past tense; quiet rows never appear', () => {
  assert.equal(toPastTense(classifyToolBlock('Read file', 'src/App.tsx')), 'Reviewed the existing project')
  assert.equal(toPastTense(classifyToolBlock('Wrote file', 'src/data/services.ts')), 'Built your catalog')
  assert.equal(toPastTense(classifyToolBlock('Wrote file', 'src/globals.css')), 'Established your design system')
  assert.equal(toPastTense(classifyToolBlock('Edited file', 'src/pages/Home.tsx')), 'Refined application components')
  assert.equal(toPastTense(classifyToolBlock('Generated an image')), 'Created your visual assets')
  assert.equal(classifyToolBlock('Updated the plan'), null)
  assert.equal(classifyToolBlock('Named the chat'), null)
  assert.equal(classifyToolBlock('Asked setup questions'), null)
})

test('ready requires the run to be complete AND the preview to be ready', () => {
  reset()
  const base = [
    rec('run.started'), rec('blueprint.ready', { appName: 'Acme' }), rec('blueprint.approved'), write('src/App.tsx'),
    todos([['a', 'completed', 'One']]), rec('build.result', { executed: true, exitCode: 0 }),
  ]
  const noPreview = buildMerchantView(base, { status: 'completed', active: false })
  assert.notEqual(noPreview.phase, 'ready')
  assert.notEqual(noPreview.state, 'complete')
  const withPreview = buildMerchantView([...base, rec('preview.ready', {})], { status: 'completed', active: false })
  assert.equal(withPreview.phase, 'ready')
  assert.equal(withPreview.state, 'complete')
  assert.equal(withPreview.preview.state, 'ready')
  assert.ok(withPreview.phases.every((p) => p.status === 'completed'))
  assert.ok(withPreview.milestones.length === 7)
  const previewBroke = buildMerchantView([...base, rec('preview.ready', {}), rec('preview.failed', {})], { status: 'completed', active: false })
  assert.notEqual(previewBroke.phase, 'ready')
  const stillRunning = buildMerchantView([...base, rec('preview.ready', {})], { status: 'running', active: true })
  assert.notEqual(stillRunning.phase, 'ready')
})

test('refining is a separate phase only when a real refinement pass is recorded', () => {
  reset()
  const base = [rec('run.started'), rec('blueprint.ready', {}), rec('blueprint.approved'), write('src/App.tsx'), rec('edit.retry', { path: 'a.ts' })]
  assert.equal(buildMerchantView(base, { status: 'running', active: true }).phase, 'building')
  const withPass = buildMerchantView([...base, rec('tool.finished', { name: 'search_replace' }, { phase: 'polish' })], { status: 'running', active: true })
  assert.equal(withPass.phase, 'refining')
  assert.equal(withPass.technical.retries, 1)
})

test('out-of-order delivery is ordered by sequence; a restored run with no live worker is not "working"', () => {
  reset()
  const events = [rec('run.started'), rec('blueprint.ready', { appName: 'A' }), rec('blueprint.approved'), write('src/App.tsx')]
  const shuffled = [events[3], events[0], events[2], events[1]]
  assert.deepEqual(buildMerchantView(shuffled, { status: 'running', active: true }).phases, buildMerchantView(events, { status: 'running', active: true }).phases)
  // Nobody driving AND silent for minutes: stopped. A run that is merely starting (active flag not set
  // yet, events still arriving) must not be shown as stopped.
  assert.equal(buildMerchantView(events, { status: 'running', active: false, silentSeconds: 600 }).state, 'stopped')
  assert.equal(buildMerchantView(events, { status: 'running', active: false, silentSeconds: 5 }).state, 'running')
  assert.equal(buildMerchantView(events, { status: 'running', active: true, silentSeconds: 600 }).state, 'running')
  assert.equal(buildMerchantView(events, { status: 'failed', active: false }).state, 'failed')
})

test('works for non-store applications and tolerates an empty run', () => {
  reset()
  assert.equal(buildMerchantView([], { status: 'preparing', active: true }).phase, 'understanding')
  const view = buildMerchantView([
    rec('run.started'), rec('blueprint.ready', { appName: 'Clinic Bookings' }), rec('blueprint.approved'),
    todos([['appt', 'in_progress', 'Build appointment booking flow: calendar, confirmation']]), write('src/pages/Booking.tsx'),
  ], { status: 'running', active: true })
  assert.equal(view.headline, 'Building Clinic Bookings')
  assert.equal(view.current.title, 'Build appointment booking flow')
  assert.equal(shortStepTitle('x'.repeat(100)).length, 70)
  assert.equal(shortStepTitle('Build appointment request flow (service, date, time slot, pet details, confirmation)'), 'Build appointment request flow')
})

test('a verified complete run shows its plan as done even if the agent never ticked the steps', () => {
  const records = [
    rec('blueprint.ready', { appName: 'Adwoa' }),
    rec('blueprint.approved', {}),
    todos([['a', 'pending', 'Storefront shell'], ['b', 'pending', 'Cart and checkout']]),
    rec('preview.ready', {}),
  ]
  const running = buildMerchantView(records, { status: 'running', active: true })
  assert.equal(running.plan.done, 0)
  const complete = buildMerchantView(records, { status: 'completed', active: false })
  assert.equal(complete.state, 'complete')
  assert.equal(complete.plan.done, 2)
  assert.equal(complete.plan.currentId, null)
})
