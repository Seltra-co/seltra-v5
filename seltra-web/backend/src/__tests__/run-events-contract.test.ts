import { JwtService } from '@nestjs/jwt'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'

const mockRunFindUnique = jest.fn()
const mockRunUpdate = jest.fn()
const mockTenantFindFirst = jest.fn()
const mockUserFindUnique = jest.fn()
const mockTransaction = jest.fn()
const mockTenantAppFindUnique = jest.fn()

jest.mock('../db', () => ({
  prisma: {
    run: {
      findUnique: (...args: unknown[]) => mockRunFindUnique(...args),
      update: (...args: unknown[]) => mockRunUpdate(...args),
    },
    tenant: { findFirst: (...args: unknown[]) => mockTenantFindFirst(...args) },
    tenantApp: { findUnique: (...args: unknown[]) => mockTenantAppFindUnique(...args) },
    user: { findUnique: (...args: unknown[]) => mockUserFindUnique(...args) },
    $transaction: (...args: unknown[]) => mockTransaction(...args),
  },
}))

import { RunService } from '../build/run.service'

const PROJECT = '00000000-0000-4000-8000-0000000000aa'
const RUN = '00000000-0000-4000-8000-0000000000bb'

describe('run event journal contract', () => {
  const jwt = new JwtService()
  let service: RunService
  let auth: string

  beforeEach(async () => {
    process.env.JWT_SECRET = 'run-events-contract-jwt-secret'
    for (const mock of [mockRunFindUnique, mockRunUpdate, mockTenantFindFirst, mockUserFindUnique, mockTransaction, mockTenantAppFindUnique]) mock.mockReset()
    mockUserFindUnique.mockResolvedValue({ id: 'user-1', deletedAt: null })
    mockTenantFindFirst.mockImplementation(async ({ where }: { where: { id: string; ownerId: string } }) =>
      where.id === PROJECT && where.ownerId === 'user-1' ? { id: PROJECT } : null)
    service = new RunService(jwt)
    auth = `Bearer ${await jwt.signAsync({ sub: 'user-1' }, { secret: process.env.JWT_SECRET })}`
  })

  it('rejects empty and oversized (>100) batches before touching the database', async () => {
    const event = { type: 'agent.narration', payload: {} }
    await expect(service.appendBatch(RUN, [], auth)).rejects.toBeInstanceOf(BadRequestException)
    await expect(service.appendBatch(RUN, Array.from({ length: 101 }, () => event), auth)).rejects.toBeInstanceOf(BadRequestException)
    expect(mockRunFindUnique).not.toHaveBeenCalled()
  })

  it.each(['completed', 'failed', 'stopped'])('does not reopen a %s run when a late non-terminal event arrives', async (state) => {
    mockRunFindUnique.mockResolvedValue({ id: RUN, projectId: PROJECT, state, lastEventSeq: 12 })
    const result = await service.append(RUN, { type: 'run.started', phase: 'build', state: 'running', payload: {} }, auth)
    expect(result).toMatchObject({ id: RUN, state })
    expect(mockTransaction).not.toHaveBeenCalled()
    expect(mockRunUpdate).not.toHaveBeenCalled()
  })

  it('stores a batch of plain events with one authorisation, one transaction and consecutive sequence numbers', async () => {
    mockRunFindUnique.mockResolvedValue({ id: RUN, projectId: PROJECT, state: 'running', lastEventSeq: 10 })
    const createMany = jest.fn().mockResolvedValue({ count: 3 })
    const findMany = jest.fn().mockResolvedValue([{ eventKey: 'dup' }])
    const queryRaw = jest.fn().mockResolvedValue([{ lastEventSeq: 13 }])
    mockTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn({ runEvent: { findMany, createMany }, $queryRaw: queryRaw }))
    const events = [
      { type: 'status', phase: 'build', payload: {}, eventKey: 'a' },
      { type: 'status', payload: {}, eventKey: 'dup' },
      { type: 'tool.call', phase: 'verify', state: 'running' as const, payload: {}, eventKey: 'b' },
      { type: 'status', payload: {}, eventKey: 'a' },
      { type: 'status', payload: {}, eventKey: 'c' },
    ]
    await expect(service.appendBatch(RUN, events, auth)).resolves.toEqual({ accepted: 5 })
    expect(mockRunFindUnique).toHaveBeenCalledTimes(1)
    expect(mockTransaction).toHaveBeenCalledTimes(1)
    const rows = createMany.mock.calls[0][0].data as Array<{ seq: number; eventKey: string }>
    expect(rows.map((row) => [row.seq, row.eventKey])).toEqual([[11, 'a'], [12, 'b'], [13, 'c']])
  })

  it('keeps events with side effects on the per-event path, in order', async () => {
    const order: string[] = []
    jest.spyOn(service, 'appendSimpleGroup').mockImplementation(async (_run, group) => { order.push(`group:${group.map((e) => e.type).join(',')}`); return group.length })
    jest.spyOn(service, 'append').mockImplementation(async (_run, event) => { order.push(`one:${event.type}`); return {} as never })
    await service.appendBatch(RUN, [
      { type: 'status', payload: {} },
      { type: 'tool.call', payload: {} },
      { type: 'file.written', payload: {} },
      { type: 'status', payload: {} },
      { type: 'asset.generated', payload: {} },
      { type: 'run.completed', payload: {} },
    ], auth)
    expect(order).toEqual(['group:status,tool.call', 'one:file.written', 'group:status', 'one:asset.generated', 'one:run.completed'])
  })

  describe('gateway build evidence', () => {
    const HASH = 'b'.repeat(64)
    const evidence = (overrides: Record<string, unknown> = {}) => ({
      userId: 'user-1',
      workspaceKey: 'a5bb7e7d4408',
      runId: RUN,
      coreAppId: 1,
      build: { executed: true, exitCode: 0, durationMs: 4200, command: 'npm run build' },
      manifest: { verified: true, pagesRouted: true, assetsVerified: true, packageScriptsValid: true, mismatches: [] as string[] },
      browserQa: { status: 'unavailable' as const, reason: 'no browser' },
      files: [{ path: 'src/main.tsx', bytes: 10, sha256: HASH }, { path: './index.html', bytes: 5, sha256: HASH }],
      ...overrides,
    })
    const wire = () => {
      const tx = {
        projectFile: { deleteMany: jest.fn().mockResolvedValue({}), createMany: jest.fn().mockResolvedValue({}) },
        runEvent: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn().mockResolvedValue({}) },
        $queryRaw: jest.fn().mockResolvedValue([{ lastEventSeq: 13 }]),
      }
      mockTransaction.mockImplementation(async (fn: (t: unknown) => unknown) => fn(tx))
      return tx
    }
    beforeEach(() => {
      mockTenantFindFirst.mockImplementation(async ({ where }: { where: Record<string, string> }) =>
        where.ownerId === 'user-1' && where.coreWorkspaceKey === 'a5bb7e7d4408' ? { id: PROJECT } : null)
      mockRunFindUnique.mockResolvedValue({ id: RUN, projectId: PROJECT, state: 'running', lastEventSeq: 10 })
      mockTenantAppFindUnique.mockResolvedValue({ corePath: '/workspace/apps/golden-comb', name: 'Golden Comb' })
    })

    it('stores the build, manifest and unavailable-QA events and the file rows in one transaction', async () => {
      const tx = wire()
      await expect(service.recordGatewayEvidence(evidence())).resolves.toEqual({ recorded: true, files: 2 })
      expect(mockTransaction).toHaveBeenCalledTimes(1)
      expect(tx.projectFile.createMany.mock.calls[0][0].data).toEqual([
        { projectId: PROJECT, path: 'apps/golden-comb/src/main.tsx', contentHash: HASH, size: 10, lastRunId: RUN },
        { projectId: PROJECT, path: 'apps/golden-comb/index.html', contentHash: HASH, size: 5, lastRunId: RUN },
      ])
      const events = tx.runEvent.createMany.mock.calls[0][0].data as Array<{ type: string; seq: number; payload: Record<string, unknown> }>
      expect(events.map((event) => [event.type, event.seq])).toEqual([['build.result', 11], ['manifest.verified', 12], ['browser.qa', 13]])
      expect(events[0].payload).toMatchObject({ executed: true, exitCode: 0, source: 'gateway' })
      expect(events[2].payload).toMatchObject({ status: 'unavailable', source: 'gateway' })
    })

    it('records a failing build and a manifest mismatch as they were observed', async () => {
      const tx = wire()
      await service.recordGatewayEvidence(evidence({ build: { executed: true, exitCode: 2, durationMs: 1, command: 'npm run build' }, manifest: { verified: true, pagesRouted: true, assetsVerified: false, packageScriptsValid: true, mismatches: ['Referenced asset /x.png is missing.'] } }))
      const events = tx.runEvent.createMany.mock.calls[0][0].data as Array<{ type: string; payload: Record<string, unknown> }>
      expect(events[0].payload.exitCode).toBe(2)
      expect(events[1].payload).toMatchObject({ verified: false, assetsVerified: false, mismatches: ['Referenced asset /x.png is missing.'] })
    })

    it('refuses a workspace the user does not own and a run from another project', async () => {
      wire()
      await expect(service.recordGatewayEvidence(evidence({ userId: 'user-2' }))).rejects.toBeInstanceOf(ForbiddenException)
      mockRunFindUnique.mockResolvedValue({ id: RUN, projectId: 'other-project', state: 'running', lastEventSeq: 1 })
      await expect(service.recordGatewayEvidence(evidence())).rejects.toBeInstanceOf(NotFoundException)
      expect(mockTransaction).not.toHaveBeenCalled()
    })

    it('does nothing for a finished run and rejects invalid file evidence', async () => {
      wire()
      mockRunFindUnique.mockResolvedValue({ id: RUN, projectId: PROJECT, state: 'completed', lastEventSeq: 20 })
      await expect(service.recordGatewayEvidence(evidence())).resolves.toEqual({ recorded: false, reason: 'run_finished' })
      mockRunFindUnique.mockResolvedValue({ id: RUN, projectId: PROJECT, state: 'running', lastEventSeq: 20 })
      await expect(service.recordGatewayEvidence(evidence({ files: [{ path: '../secret', bytes: 1, sha256: HASH }] }))).rejects.toBeInstanceOf(BadRequestException)
      await expect(service.recordGatewayEvidence(evidence({ files: [{ path: 'a.ts', bytes: 1, sha256: 'nothex' }] }))).rejects.toBeInstanceOf(BadRequestException)
      expect(mockTransaction).not.toHaveBeenCalled()
    })
  })

  it('refuses to append to a run whose project belongs to another user', async () => {
    mockRunFindUnique.mockResolvedValue({ id: RUN, projectId: PROJECT, state: 'running', lastEventSeq: 1 })
    const other = `Bearer ${await jwt.signAsync({ sub: 'user-2' }, { secret: process.env.JWT_SECRET })}`
    mockUserFindUnique.mockResolvedValue({ id: 'user-2', deletedAt: null })
    await expect(service.append(RUN, { type: 'agent.narration', payload: {} }, other)).rejects.toBeInstanceOf(ForbiddenException)
    expect(mockTransaction).not.toHaveBeenCalled()
  })
})
