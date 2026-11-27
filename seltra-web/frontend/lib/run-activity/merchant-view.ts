/**
 * Merchant-facing view of a build run.
 *
 * Pure presentation logic: it reads the run events the dashboard already records and derives a
 * calm, structured view (one phase, one current activity, one plan). It never changes what the
 * agent does, never invents progress, and never discards events: the raw history stays available
 * to the "Technical activity" section.
 *
 * Phases are derived from evidence, not from the recorded `phase` field (which flips between
 * values in real runs) and not from timers. They only ever move forward.
 */

export type MerchantRecord = {
  seq: number
  ts: string
  type: string
  phase?: string | null
  agent?: string | null
  payload: Record<string, unknown>
}

export type MerchantRunStatus =
  | 'preparing' | 'running' | 'waiting_for_user' | 'interrupted' | 'resuming'
  | 'finished_with_issues' | 'completed' | 'failed' | 'cancelled'

const VERIFYING_ACTIVITIES = new Set(['Checking your application', 'Starting your preview', 'Resolving implementation issues'])

/** A run nobody is driving, silent for this long, is shown as stopped rather than "working". */
export const STOPPED_AFTER_SILENT_SECONDS = 90

export const PHASE_ORDER = ['understanding', 'planning', 'preparing', 'building', 'refining', 'verifying', 'ready'] as const
export type MerchantPhaseId = (typeof PHASE_ORDER)[number]

export const PHASE_LABEL: Record<MerchantPhaseId, string> = {
  understanding: 'Understanding',
  planning: 'Planning',
  preparing: 'Preparing',
  building: 'Building',
  refining: 'Refining',
  verifying: 'Testing',
  ready: 'Ready',
}

export const PHASE_HEADLINE: Record<MerchantPhaseId, string> = {
  understanding: 'Understanding your business',
  planning: 'Planning your application',
  preparing: 'Preparing your workspace',
  building: 'Building your application',
  refining: 'Refining your application',
  verifying: 'Testing your application',
  ready: 'Your application is ready',
}

export type PhaseStatus = 'pending' | 'active' | 'completed'
export type PlanStepStatus = 'pending' | 'in_progress' | 'completed' | 'failed'
export type PlanStep = { id: string; title: string; status: PlanStepStatus }
export type PreviewState = 'not_started' | 'starting' | 'ready' | 'failed'

export type MerchantView = {
  phase: MerchantPhaseId
  phases: Array<{ id: MerchantPhaseId; label: string; status: PhaseStatus }>
  /** running: work in progress; waiting: needs the merchant; stopped: interrupted/cancelled; failed; complete. */
  state: 'running' | 'waiting' | 'stopped' | 'failed' | 'complete'
  appName: string
  headline: string
  subhead: string
  current: { title: string; detail?: string } | null
  gate: 'approval' | 'answers' | null
  plan: { steps: PlanStep[]; done: number; total: number; currentId: string | null; currentIndex: number } | null
  assets: { total: number; ready: number; failedAttempts: number } | null
  preview: { state: PreviewState; label: string }
  milestones: Array<{ id: MerchantPhaseId; label: string; summary: string }>
  /** Finished work as short past-tense lines, in the order it happened (the dim lines of the thread). */
  history: string[]
  technical: { events: number; toolCalls: number; fileOperations: number; retries: number; imageAttempts: number }
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const lower = (value: unknown): string => str(value).toLowerCase()

const READ_TOOLS = /^(read_file|read|list_files|grep|code_search|read_logs|web_search|web_fetch)$/
const WRITE_TOOLS = /^(write_file|write|create_file|copy_file|rename_file|rename)$/
const EDIT_TOOLS = /^(search_replace|edit_file|edit|delete_file|delete)$/
const QUIET_TOOLS = /^(update_todos|set_chat_summary|planning_questionnaire)$/

function toolKey(name: unknown): string {
  return lower(name).replace(/^(?:dyad|seltra)[-_]/, '').replace(/-/g, '_')
}

function toolPath(payload: Record<string, unknown>): string {
  const input = payload.input && typeof payload.input === 'object' ? (payload.input as Record<string, unknown>) : {}
  return str(payload.target) || str(payload.path) || str(input.path) || str(input.file_path) || str(input.filePath)
}

/** What a file is for, in merchant terms. Generic across business types (not store-specific). */
export function classifyPath(path: string): string {
  const p = path.replace(/\\/g, '/').toLowerCase()
  if (!p) return 'Creating application components'
  if (/(^|\/)(globals?\.css|tailwind\.config|theme|tokens?)(\.|\/|$)/.test(p) || /(^|\/)styles?\//.test(p)) return 'Establishing your design system'
  if (/(cart|checkout|payment|order|basket)/.test(p)) return 'Setting up checkout and shopping'
  if (/(^|\/)(data|catalog|products?|services?|inventory|menu|listings?|content)(\/|\.|$)/.test(p)) return 'Building your catalog'
  if (/(account|auth|sign-?in|sign-?up|login|profile|dashboard)/.test(p)) return 'Building customer accounts'
  if (/(contact|quote|enquir|booking|appointment|form)/.test(p)) return 'Building forms and contact flows'
  if (/(layout|navbar|nav|header|footer|sidebar|shell)/.test(p)) return 'Building navigation and shared components'
  if (/(^|\/)(pages|routes|app)\//.test(p) || /(^|\/)(app|router|routes|main)\.(tsx?|jsx?)$/.test(p)) return 'Setting up application pages'
  if (/(^|\/)public\//.test(p) || /\.(png|jpe?g|svg|webp|gif)$/.test(p)) return 'Preparing your assets'
  if (/(^|\/)components\//.test(p)) return 'Creating application components'
  return 'Building your application'
}

/** One merchant-facing label for a single internal operation, or null when it should stay quiet. */
export function classifyActivity(record: MerchantRecord): string | null {
  const type = record.type
  if (type === 'file.written') return classifyPath(str(record.payload.path))
  if (type === 'tool.started' || type === 'tool.finished') {
    const key = toolKey(record.payload.name)
    if (QUIET_TOOLS.test(key)) return null
    if (key === 'write_app_blueprint') return 'Planning your application'
    if (key === 'generate_image') return 'Creating your visual assets'
    if (key === 'add_dependency') return 'Setting up project dependencies'
    if (key === 'restart_app') return 'Starting your preview'
    if (key === 'run_type_checks' || key === 'run_pre_commit') return 'Checking your application'
    if (READ_TOOLS.test(key)) return 'Understanding the existing project'
    if (EDIT_TOOLS.test(key)) return 'Refining application components'
    if (WRITE_TOOLS.test(key)) return classifyPath(toolPath(record.payload))
    return null
  }
  if (type === 'edit.retry' || type === 'edit.failed') return 'Resolving implementation issues'
  if (type === 'image.generation' || type === 'asset.updated' || type === 'asset.generated' || type === 'asset.planned') return 'Creating your visual assets'
  if (type === 'build.result' || type === 'browser.qa' || type === 'verify.result') return 'Checking your application'
  if (type.startsWith('preview.') || type === 'terminal.output') return 'Starting your preview'
  return null
}

const PAST_TENSE: Record<string, string> = {
  'Understanding the existing project': 'Reviewed the existing project',
  'Creating application components': 'Created application components',
  'Building your catalog': 'Built your catalog',
  'Setting up checkout and shopping': 'Set up checkout and shopping',
  'Establishing your design system': 'Established your design system',
  'Building customer accounts': 'Built customer accounts',
  'Building forms and contact flows': 'Built forms and contact flows',
  'Building navigation and shared components': 'Built navigation and shared components',
  'Setting up application pages': 'Set up application pages',
  'Preparing your assets': 'Prepared your assets',
  'Refining application components': 'Refined application components',
  'Resolving implementation issues': 'Resolved implementation issues',
  'Creating your visual assets': 'Created your visual assets',
  'Checking your application': 'Checked your application',
  'Starting your preview': 'Started your preview',
  'Setting up project dependencies': 'Set up project dependencies',
  'Planning your application': 'Planned your application',
}

/** The finished form of a present-tense activity label ("Building your catalog" -> "Built your catalog"). */
export function toPastTense(label: string): string {
  return PAST_TENSE[label] ?? label
}

/**
 * The merchant-facing activity for a tool row shown in the thread (its label, e.g. "Wrote file", and target
 * path). Quiet tools (plan updates, chat naming, questions) return null and never become a line.
 */
export function classifyToolBlock(label: string, target?: string): string | null {
  const text = label.trim().toLowerCase()
  if (/^(read file|listed files|searched code|searched the web|read a web page|read app logs)/.test(text)) return 'Understanding the existing project'
  if (/^(wrote file|copied file|renamed file)/.test(text)) return classifyPath(target ?? '')
  if (/^(edited file|deleted file)/.test(text)) return 'Refining application components'
  if (/^generated an image/.test(text)) return 'Creating your visual assets'
  if (/^added a package/.test(text)) return 'Setting up project dependencies'
  if (/^restarted the app/.test(text)) return 'Starting your preview'
  if (/^(checked types|ran checks)/.test(text)) return 'Checking your application'
  if (/^wrote the app plan/.test(text)) return 'Planning your application'
  return null
}

/** Short plan-step title: the part before a colon or dash, capped. */
export function shortStepTitle(title: string): string {
  const head = title.split(/\s[—–-]\s|:|\s\(/)[0].trim() || title.trim()
  return head.length > 72 ? `${head.slice(0, 69).trimEnd()}…` : head
}

function normalizeStepStatus(value: unknown): PlanStepStatus {
  const status = lower(value)
  if (status === 'completed' || status === 'done' || status === 'complete') return 'completed'
  if (status === 'in_progress' || status === 'active' || status === 'running') return 'in_progress'
  if (status === 'failed' || status === 'blocked' || status === 'error') return 'failed'
  return 'pending'
}

/**
 * Plan steps keep the id they were given. Completed work stays completed (a later, older or
 * partial list cannot reopen it) unless the agent explicitly reports the step as failed.
 */
export function foldPlanSteps(records: readonly MerchantRecord[]): PlanStep[] {
  const order: string[] = []
  const steps = new Map<string, PlanStep>()
  for (const record of records) {
    if (record.type !== 'step.progress' || !Array.isArray(record.payload.todos)) continue
    record.payload.todos.forEach((raw, index) => {
      if (!raw || typeof raw !== 'object') return
      const todo = raw as Record<string, unknown>
      const id = str(todo.id) || `step-${index}`
      const title = str(todo.content) || str(todo.title) || 'Build step'
      const incoming = normalizeStepStatus(todo.status)
      const previous = steps.get(id)
      const status = previous?.status === 'completed' && incoming !== 'failed' ? 'completed' : incoming
      steps.set(id, { id, title, status })
      if (!previous) order.push(id)
    })
  }
  return order.map((id) => steps.get(id) as PlanStep)
}

function isWriteEvidence(record: MerchantRecord): boolean {
  if (record.type === 'file.written') return true
  if (record.type !== 'tool.started' && record.type !== 'tool.finished') return false
  const key = toolKey(record.payload.name)
  return WRITE_TOOLS.test(key) || EDIT_TOOLS.test(key)
}

function planStepIsVerification(step: PlanStep): boolean {
  return /\b(verify|verification|qa|test|testing|check|validate)\b/i.test(step.title)
}

export function buildMerchantView(
  input: readonly MerchantRecord[],
  options: { status: MerchantRunStatus; active: boolean; silentSeconds?: number },
): MerchantView {
  const { status, active, silentSeconds = 0 } = options
  // Events can arrive out of order; the sequence number is the real order.
  const records = [...input].sort((a, b) => a.seq - b.seq)
  const steps = foldPlanSteps(records)
  const has = (type: string) => records.some((record) => record.type === type)

  const blueprint = [...records].reverse().find((record) => record.type === 'blueprint.ready')
  const appName = str(blueprint?.payload.appName) || str(blueprint?.payload.app_name)
  const approved = has('blueprint.approved')
  const wroteBlueprint = records.some((record) => (record.type === 'tool.started' || record.type === 'tool.finished') && toolKey(record.payload.name) === 'write_app_blueprint')
  const hasPlan = Boolean(blueprint) || steps.length > 0 || wroteBlueprint

  const firstWrite = records.findIndex(isWriteEvidence)
  // Building starts at the first real change, or when the agent starts working a (non-verification)
  // plan step after approval: both are recorded events, not timers.
  const stepStarted = approved && steps.some((step) => step.status !== 'pending' && !planStepIsVerification(step))
  const buildStarted = firstWrite >= 0 || stepStarted
  const afterBuild = (predicate: (record: MerchantRecord) => boolean) => buildStarted && records.slice(Math.max(firstWrite >= 0 ? firstWrite : records.findIndex((record) => record.type === 'blueprint.approved'), 0)).some(predicate)

  const refineEvidence = afterBuild((record) => record.phase === 'improve' || record.phase === 'polish')
  const verifyEvidence =
    has('build.result') || has('browser.qa') || has('verify.result') ||
    afterBuild((record) => record.phase === 'verify' || record.phase === 'verifying' || record.phase === 'inspect') ||
    steps.some((step) => planStepIsVerification(step) && step.status !== 'pending')

  const previewReady = has('preview.ready')
  const previewFailedAfterReady = (() => {
    const lastFail = records.map((record) => record.type).lastIndexOf('preview.failed')
    const lastReady = records.map((record) => record.type).lastIndexOf('preview.ready')
    return lastFail > lastReady
  })()
  // "Ready" needs the real completion conditions, not just a preview frame or a stopped builder.
  const ready = status === 'completed' && previewReady && !previewFailedAfterReady

  let reached = records.length ? 0 : -1
  if (hasPlan) reached = Math.max(reached, 1)
  if (approved || buildStarted) reached = Math.max(reached, 2)
  if (buildStarted) reached = Math.max(reached, 3)
  if (refineEvidence) reached = Math.max(reached, 4)
  if (verifyEvidence) reached = Math.max(reached, 5)
  if (ready) reached = 6
  const phase: MerchantPhaseId = PHASE_ORDER[Math.max(0, reached)]

  const state: MerchantView['state'] =
    status === 'failed' ? 'failed'
    : status === 'cancelled' || status === 'interrupted' ? 'stopped'
    : status === 'waiting_for_user' ? 'waiting'
    : ready ? 'complete'
    // Not "working" only when nothing is driving the run AND nothing has been heard for a while.
    // (The page's `active` flag is briefly false while a run is starting, so it is not enough on its own.)
    : !active && silentSeconds > STOPPED_AFTER_SILENT_SECONDS ? 'stopped'
    : 'running'

  let gate: MerchantView['gate'] = null
  if (status === 'waiting_for_user') gate = hasPlan && !approved ? 'approval' : 'answers'

  const phases = PHASE_ORDER.map((id, index) => ({
    id,
    label: PHASE_LABEL[id],
    status: (index < reached || (index === reached && id === 'ready') ? 'completed' : index === reached ? 'active' : 'pending') as PhaseStatus,
  }))

  // Plan progress is derived only from the plan steps' own states.
  const currentStep = steps.find((step) => step.status === 'in_progress') ?? null
  // Once the run is verified complete, a checklist the agent never ticked off ("0 of 9 done") would contradict the
  // finish, so show the steps as done.
  const shownSteps = ready ? steps.map((step) => (step.status === 'failed' ? step : { ...step, status: 'completed' as const })) : steps
  const done = shownSteps.filter((step) => step.status === 'completed').length
  const currentIndex = currentStep && !ready ? steps.indexOf(currentStep) : Math.min(done, Math.max(steps.length - 1, 0))
  const plan = steps.length ? { steps: shownSteps, done, total: steps.length, currentId: ready ? null : currentStep?.id ?? null, currentIndex } : null

  // One current activity: the latest meaningful operation, framed by the active plan step.
  let category: string | null = null
  for (let index = records.length - 1; index >= 0 && index >= records.length - 40; index--) {
    const label = classifyActivity(records[index])
    if (label) { category = label; break }
  }
  let current: MerchantView['current'] = null
  if (state === 'complete') current = { title: PHASE_HEADLINE.ready }
  else if (gate === 'approval') current = { title: 'Waiting for your approval', detail: 'Review the plan to continue' }
  else if (gate === 'answers') current = { title: 'Waiting for your answers', detail: 'A few questions will shape your application' }
  // The header already says what the early phases are; a second line would only repeat it.
  else if (phase === 'understanding' || phase === 'planning') current = null
  else if (phase === 'preparing') current = { title: category ?? PHASE_HEADLINE.preparing }
  // While testing, only testing-related activity is shown (an old "reading files" line would be stale).
  else if (phase === 'verifying') current = category && VERIFYING_ACTIVITIES.has(category) ? { title: category } : null
  else if (currentStep) current = { title: shortStepTitle(currentStep.title), detail: category ?? undefined }
  else current = { title: category ?? PHASE_HEADLINE[phase] }

  // Image generation: one grouped activity, never one row per attempt.
  const slots = new Map<string, boolean>()
  let imageAttempts = 0
  let failedAttempts = 0
  let planned = 0
  for (const record of records) {
    const payload = record.payload
    if (record.type === 'asset.updated' || record.type === 'asset.generated' || record.type === 'asset.failed') {
      const slot = str(payload.slot) || 'asset'
      const readyNow = record.type === 'asset.generated' || lower(payload.state) === 'generated' || Boolean(payload.url)
      slots.set(slot, Boolean(slots.get(slot)) || readyNow)
    }
    if (record.type === 'assets.planned') planned = Math.max(planned, Array.isArray(payload.slots) ? payload.slots.length : typeof payload.count === 'number' ? payload.count : 0)
    if (record.type === 'image.generation') {
      imageAttempts++
      if (payload.status === 'failed' || payload.state === 'failed' || payload.type === 'failed') failedAttempts++
    }
  }
  const assetTotal = Math.max(slots.size, planned)
  const assets = assetTotal ? { total: assetTotal, ready: [...slots.values()].filter(Boolean).length, failedAttempts } : null
  // When image generation IS the current activity, carry its count there instead of a second line.
  if (current && assets && current.title === 'Creating your visual assets') current = { ...current, detail: `${assets.ready} of ${assets.total} ready` }

  const lastPreview = [...records].reverse().find((record) => record.type === 'preview.ready' || record.type === 'preview.failed' || record.type === 'preview.restoring')
  const preview: MerchantView['preview'] =
    lastPreview?.type === 'preview.ready' ? { state: 'ready', label: 'Preview ready' }
    : lastPreview?.type === 'preview.failed' ? { state: 'failed', label: 'Preview unavailable' }
    : lastPreview?.type === 'preview.restoring' || has('terminal.output') ? { state: 'starting', label: 'Starting your preview' }
    : { state: 'not_started', label: 'Preview will appear when it is ready' }

  const questionsAnswered = records.filter((record) => record.type === 'questionnaire.answered').length
  const retries = records.filter((record) => record.type === 'edit.retry').length
  const summaries: Record<MerchantPhaseId, string> = {
    understanding: questionsAnswered ? `${questionsAnswered} ${questionsAnswered === 1 ? 'question' : 'questions'} answered` : 'Request understood',
    planning: plan ? `Plan with ${plan.total} ${plan.total === 1 ? 'step' : 'steps'}` : 'Plan ready',
    preparing: 'Workspace ready',
    building: plan ? `${plan.done} of ${plan.total} steps completed` : 'Application built',
    refining: retries ? `${retries} ${retries === 1 ? 'issue' : 'issues'} resolved` : 'Refinements applied',
    verifying: 'Checks completed',
    ready: 'Ready to preview',
  }
  const milestones = phases.filter((item) => item.status === 'completed').map((item) => ({ id: item.id, label: item.label, summary: summaries[item.id] }))

  // "Step n of N" only while the plan is what is being worked; not while testing or refining.
  const stepLabel = plan && phase === 'building' ? ` · Step ${Math.min(plan.currentIndex + 1, plan.total)} of ${plan.total}` : ''
  const headline = state === 'complete' ? PHASE_HEADLINE.ready : phase === 'building' || phase === 'refining' || phase === 'verifying' ? (appName ? `${phase === 'verifying' ? 'Testing' : 'Building'} ${appName}` : PHASE_HEADLINE[phase]) : PHASE_HEADLINE[phase]
  // Supporting text for the phase that has actually been reached (never a made-up percentage).
  const SUPPORT: Record<MerchantPhaseId, string> = {
    understanding: 'Understanding your requirements',
    planning: 'Structuring pages and functionality',
    preparing: 'Setting up the project and assets',
    building: 'Building your application',
    refining: 'Refining your application',
    verifying: 'Testing your application',
    ready: 'Preview it, keep editing, or publish',
  }
  const subhead = `${SUPPORT[phase]}${state === 'complete' ? '' : stepLabel}`

  // Finished work, in order: phase milestones first, then each change of activity (consecutive repeats
  // collapse). The activity still in progress is the shimmering "current" line, not part of the history.
  const sequence: string[] = []
  for (const record of records) {
    const label = classifyActivity(record)
    if (label && sequence.at(-1) !== label) sequence.push(label)
  }
  const activeLabel = state === 'running' ? category : null
  const finished = sequence.length && activeLabel && sequence.at(-1) === activeLabel ? sequence.slice(0, -1) : sequence
  const history = [
    ...(reached >= 1 ? ['Understood your business'] : []),
    ...(reached >= 2 ? [`Planned ${appName || 'your application'}`] : []),
    ...finished.map(toPastTense).filter((line, index, all) => all.indexOf(line) === index),
  ]

  let toolCalls = 0
  let fileOperations = 0
  for (const record of records) {
    if (record.type === 'tool.started') toolCalls++
    if (record.type === 'file.written' || (record.type === 'tool.finished' && isWriteEvidence(record))) fileOperations++
  }

  return {
    phase, phases, state, appName, headline, subhead, current, gate, plan, assets, preview, milestones, history,
    technical: { events: records.length, toolCalls, fileOperations, retries, imageAttempts },
  }
}
