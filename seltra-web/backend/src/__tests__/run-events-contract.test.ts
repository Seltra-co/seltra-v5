import { JwtService } from '@nestjs/jwt'
import { BadRequestException, ForbiddenException } from '@nestjs/common'

const mockRunFindUnique = jest.fn()
const mockRunUpdate = jest.fn()
const mockTenantFindFirst = jest.fn()
const mockUserFindUnique = jest.fn()
const mockTransaction = jest.fn()

jest.mock('../db', () => ({
  prisma: {
    run: {
      findUnique: (...args: unknown[]) => mockRunFindUnique(...args),
      update: (...args: unknown[]) => mockRunUpdate(...args),
    },
    tenant: { findFirst: (...args: unknown[]) => mockTenantFindFirst(...args) },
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
    for (const mock of [mockRunFindUnique, mockRunUpdate, mockTenantFindFirst, mockUserFindUnique, mockTransaction]) mock.mockReset()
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

  it('refuses to append to a run whose project belongs to another user', async () => {
    mockRunFindUnique.mockResolvedValue({ id: RUN, projectId: PROJECT, state: 'running', lastEventSeq: 1 })
    const other = `Bearer ${await jwt.signAsync({ sub: 'user-2' }, { secret: process.env.JWT_SECRET })}`
    mockUserFindUnique.mockResolvedValue({ id: 'user-2', deletedAt: null })
    await expect(service.append(RUN, { type: 'agent.narration', payload: {} }, other)).rejects.toBeInstanceOf(ForbiddenException)
    expect(mockTransaction).not.toHaveBeenCalled()
  })
})
