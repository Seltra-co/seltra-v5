jest.mock('../db', () => ({ prisma: {} }))
jest.mock('../auth/resolve-user', () => ({ resolveUserIdFromAuthorization: jest.fn() }))

import { prisma } from '../db'
import { resolveUserIdFromAuthorization } from '../auth/resolve-user'
import { canAppendToTerminalRun, RunService, runStalenessSeconds, staleRunDisposition, terminalRunState, workflowEventType, workflowPayload } from '../build/run.service'

describe('run workflow event mapping', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(prisma as any).tenant = {
      findFirst: jest.fn().mockResolvedValue({ id: 'project-1' }),
      findUnique: jest.fn().mockResolvedValue({ heroSnapshotUrl: 'https://example.test/hero.png' }),
    }
    ;(prisma as any).tenantApp = {
      findFirst: jest.fn().mockResolvedValue({ heroSnapshotUrl: 'https://example.test/hero.png', lastPushedSha: 'abc123def456', lastCommitSha: 'abc123def456' }),
    }
    ;(prisma as any).projectSnapshot = {
      findFirst: jest.fn().mockResolvedValue({ id: 'snapshot-1', runId: 'run-1', label: 'Build completed', createdAt: new Date() }),
      findMany: jest.fn().mockResolvedValue([{ id: 'snapshot-1', runId: 'run-1', label: 'Build completed', kind: 'final', createdAt: new Date() }]),
    }
    ;(prisma as any).projectFile = {
      findMany: jest.fn().mockResolvedValue([{ projectId: 'project-1', path: 'src/App.tsx', contentHash: 'hash' }]),
    }
    ;(prisma as any).run = {
      findFirst: jest.fn().mockResolvedValue({ id: 'run-1', state: 'running', phase: 'building', workspaceId: 'workspace-1' }),
    }
    ;(resolveUserIdFromAuthorization as jest.Mock).mockResolvedValue('user-1')
  })
  it('maps file.written to a normalized, bounded path and byte count only', () => {
    const payload = workflowPayload('file.written', {
      path: '  src\\pages\\.\\index.tsx  ',
      bytes: 128,
      sha256: 'a'.repeat(64),
      content: 'must not be forwarded',
    })

    expect(workflowEventType('file.written')).toBe('file_written')
    expect(payload).toEqual({ path: 'src/pages/index.tsx', bytes: 128 })
    expect(Object.keys(payload)).toEqual(['path', 'bytes'])
  })

  it('limits the file path to 240 characters', () => {
    const payload = workflowPayload('file.written', { path: `${'a'.repeat(250)}.tsx`, bytes: 1 })
    expect((payload.path as string)).toHaveLength(240)
  })

  it.each([
    [{ executed: true, exitCode: 0 }, 'Build passed'],
    [{ executed: true, exitCode: 2 }, 'Build failed (exit 2)'],
    [{ executed: true, exitCode: 2, timedOut: true }, 'Build timed out'],
  ])('maps build.result to status message %s', (payload, message) => {
    expect(workflowEventType('build.result')).toBe('status')
    expect(workflowPayload('build.result', payload)).toEqual({ message })
  })

  it('maps agent narration to a bounded, user-visible workflow message', () => {
    const narration = 'The agent is building the storefront.'
    expect(workflowEventType('agent.narration')).toBe('message')
    expect(workflowPayload('agent.narration', { summary: narration })).toEqual({ summary: narration })
    expect(workflowPayload('agent.narration', { summary: 'a'.repeat(1300) }).summary).toHaveLength(1200)
  })

  it.each(['error', 'message', 'reason'])('maps run.failed from the %s field', (field) => {
    expect(workflowPayload('run.failed', { [field]: 'Specific build failure.' }).user_message).toBe('Specific build failure.')
  })

  it('keeps appendBatch input order stable across repeated batches', async () => {
    const service = new RunService({} as any)
    const order: string[] = []
    jest.spyOn(service, 'appendSimpleGroup').mockImplementation(async (_runId, group) => {
      for (const event of group) order.push(String(event.payload?.index))
      return group.length
    })
    jest.spyOn(service, 'append').mockImplementation(async (_runId, event) => {
      order.push(String(event.payload?.index))
      return {} as any
    })
    for (let iteration = 0; iteration < 50; iteration++) {
      order.length = 0
      await service.appendBatch('run-1', Array.from({ length: 20 }, (_, index) => ({ type: 'status', payload: { index } })))
      expect(order).toEqual(Array.from({ length: 20 }, (_, index) => String(index)))
    }
  })

  it.each([
    'For every new build request, the first visible assistant output must be exactly one sentence.',
    '<think>private reasoning</think>',
    '{"debug":"internal state"}',
  ])('does not expose prompt instructions, reasoning, or raw JSON narration', (summary) => {
    expect(workflowPayload('agent.narration', { summary })).toEqual({})
  })

  it('maps run start and completion to concise user-facing updates', () => {
    expect(workflowPayload('run.started', {})).toEqual({ status: 'Starting your build' })
    expect(workflowEventType('run.completed')).toBe('message')
    expect(workflowPayload('run.completed', {})).toEqual({ summary: 'Your app is ready to preview.' })
    expect(workflowPayload('run.completed', { status: 'degraded', reasons: ['placeholder image fallback', 'browser QA unavailable'], summary: 'App ready with warnings.' })).toEqual({
      status: 'degraded',
      reasons: ['placeholder image fallback', 'browser QA unavailable'],
      summary: 'App ready with warnings.',
    })
  })

  it('makes preview failure and completed runs explicit terminal transitions', () => {
    expect(terminalRunState('preview.failed')).toBe('failed')
    expect(workflowEventType('preview.failed')).toBe('error')
    expect(workflowPayload('preview.failed', { error: 'Preview returned HTTP 503.' })).toEqual({
      state: 'unavailable',
      reason: 'Preview returned HTTP 503.',
    })
    expect(terminalRunState('run.completed')).toBe('completed')
    expect(canAppendToTerminalRun('completed', 'preview.failed')).toBe(true)
    expect(canAppendToTerminalRun('completed', 'file.written')).toBe(false)
    expect(canAppendToTerminalRun('failed', 'preview.ready')).toBe(false)
  })

  it('fails stale verifying runs and keeps the configured staleness threshold', () => {
    expect(staleRunDisposition({ state: 'running', phase: 'verifying' })).toEqual({
      state: 'failed',
      type: 'run.failed',
    })
    expect(staleRunDisposition({ state: 'running', phase: 'building' })).toEqual({
      state: 'interrupted',
      type: 'run.interrupted',
    })
    expect(runStalenessSeconds('300')).toBe(300)
    expect(runStalenessSeconds('invalid')).toBe(900)
    expect(runStalenessSeconds('1')).toBe(60)
  })

  it('runs stale cleanup opportunistically and throttles repeated snapshots', async () => {
    const service = new RunService({} as any)
    let swept = false
    ;(prisma as any).run.findUnique = jest.fn().mockImplementation(() => Promise.resolve({
      id: 'run-1',
      projectId: 'project-1',
      state: swept ? 'failed' : 'running',
      events: [],
    }))
    const sweep = jest.spyOn(service as any, 'runReaperSafely').mockImplementation(async () => { swept = true })

    const first = await service.snapshot('run-1', 'Bearer token')
    const second = await service.snapshot('run-1', 'Bearer token')

    expect(sweep).toHaveBeenCalledTimes(1)
    expect(first?.state).toBe('failed')
    expect(second?.state).toBe('failed')
  })

  it('wakes active event streams when an event is persisted', async () => {
    const service = new RunService({} as any)
    const persistedEvent = {
      seq: 1,
      ts: new Date(),
      type: 'step.progress',
      phase: 'building',
      agent: 'builder',
      payload: { current: 'Building the app', emittedAt: '2026-11-21T00:00:00.000Z', coreFrameDiagnostics: [{ channel: 'secret-debug' }] },
    }
    let persisted = false
    ;(prisma as any).run.findUnique = jest.fn().mockImplementation((query) => {
      if (query.select) return Promise.resolve({ projectId: 'project-1' })
      if (query.include) return Promise.resolve({ state: 'running', events: persisted ? [persistedEvent] : [] })
      return Promise.resolve({ id: 'run-1', projectId: 'project-1', state: 'running', phase: 'building' })
    })
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ lastEventSeq: 1 }]),
      runEvent: {
        create: jest.fn().mockResolvedValue(persistedEvent),
        findUniqueOrThrow: jest.fn().mockResolvedValue(persistedEvent),
      },
    }
    ;(prisma as any).$transaction = jest.fn(async (callback) => {
      const result = await callback(tx)
      persisted = true
      return result
    })

    let resolveEvent!: (event: unknown) => void
    const receivedEvent = new Promise((resolve) => { resolveEvent = resolve })
    const subscription = service.stream('run-1', 'Bearer token', 0).subscribe((event) => {
      if (event.type === 'run-event') resolveEvent(event)
    })

    await service.appendInternal('run-1', {
      type: 'step.progress',
      phase: 'building',
      payload: { current: 'Building the app' },
    })
    await expect(receivedEvent).resolves.toMatchObject({
      type: 'run-event',
      data: { seq: 1, ts: '2026-11-21T00:00:00.000Z', payload: { current: 'Building the app' }, sourcePayload: { current: 'Building the app', emittedAt: '2026-11-21T00:00:00.000Z' } },
    })
    subscription.unsubscribe()
  })

  it('streams preview settlement events after worker completion, then completes', async () => {
    const service = new RunService({} as any)
    const workerEvent = { seq: 1, ts: new Date('2026-11-21T00:00:00Z'), type: 'run.worker.completed', phase: 'verify', agent: 'supervisor', eventKey: null, payload: { outcome: 'completed' } }
    const previewEvent = { seq: 2, ts: new Date('2026-11-21T00:00:01Z'), type: 'preview.failed', phase: 'verify', agent: 'builder', eventKey: null, payload: { error: 'Preview unavailable.' } }
    let persistedEvents: Array<typeof workerEvent | typeof previewEvent> = [workerEvent]
    ;(prisma as any).run.findUnique = jest.fn().mockImplementation((query) => {
      if (query.select) return Promise.resolve({ projectId: 'project-1' })
      if (query.include) return Promise.resolve({ state: 'completed', events: persistedEvents.filter((event) => event.seq > (query.include.events.where.seq.gt ?? 0)) })
      return Promise.resolve({ id: 'run-1', projectId: 'project-1', state: 'completed' })
    })
    let sawPreviewFailure = false
    let complete = false
    const subscription = service.stream('run-1', 'Bearer token', 0).subscribe({
      next: (event) => { if (event.type === 'run-event' && (event.data as any).sourceType === 'preview.failed') sawPreviewFailure = true },
      complete: () => { complete = true },
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(complete).toBe(false)
    persistedEvents = [workerEvent, previewEvent]
    ;(service as any).runWake.emit('run-1')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sawPreviewFailure).toBe(true)
    expect(complete).toBe(true)
    subscription.unsubscribe()
  })

  it('accepts planner-style questionnaire payloads and save/restore lifecycle events', () => {
    expect(workflowPayload('questionnaire.requested', { questionnaire: [{ id: 'brand' }] })).toEqual({ questionCount: 1, questions: [{ id: 'brand' }] })
    expect(workflowPayload('save.state', { state: 'saved', sha: 'a'.repeat(64), filesCount: 3 })).toEqual({ state: 'saved', sha: 'a'.repeat(64), filesCount: 3 })
    expect(workflowPayload('restore.state', { state: 'ready', reason: 'Preview is ready.' })).toEqual({ state: 'ready', reason: 'Preview is ready.' })
  })

  it('filters prompt leaks and JSON from every user-visible message mapping', () => {
    expect(workflowPayload('phase.changed', { status: '{"internal":"state"}' })).toEqual({ status: 'Working' })
    expect(workflowPayload('run.completed', { summary: '<think>private thoughts</think>' })).toEqual({ summary: 'Your app is ready to preview.' })
    expect(workflowPayload('run.summary', { summary: 'The first visible assistant output is a system prompt.' }).summary)
      .toBe('Build complete. The preview passed its HTTP 200 check.')
  })

  it('returns a restore payload with durable save state and replay metadata', async () => {
    const service = new RunService({} as any)
    const result = await service.restore('project-1', 'Bearer token')

    expect(resolveUserIdFromAuthorization).toHaveBeenCalledWith('Bearer token', expect.anything())
    expect(result.saveState).toBe('saved')
    expect(result.lastSavePointSha).toBe('abc123def456')
    expect(result.heroUrl).toBe('https://example.test/hero.png')
    expect(result.replay).toEqual({
      runId: 'run-1',
      eventsUrl: '/api/v5/runs/run-1/events',
      checkpoints: [{ id: 'snapshot-1', runId: 'run-1', label: 'Build completed', kind: 'final', createdAt: expect.any(Date) }],
    })
    expect(result.sandbox).toEqual({ state: 'running', runId: 'run-1', workspaceId: 'workspace-1' })
    expect(result.snapshot).toEqual({ id: 'snapshot-1', runId: 'run-1', label: 'Build completed', createdAt: expect.any(Date) })
  })
})
