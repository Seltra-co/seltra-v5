import { JwtService } from '@nestjs/jwt'
import { Logger, NotFoundException } from '@nestjs/common'

const mockTenantFindUnique = jest.fn()
const mockUserFindUnique = jest.fn()

jest.mock('../db', () => ({
  prisma: {
    tenant: { findUnique: (...args: unknown[]) => mockTenantFindUnique(...args) },
    user: { findUnique: (...args: unknown[]) => mockUserFindUnique(...args) },
  },
}))

import { BuilderService } from '../builder/builder.service'

const PROJECT_ID = '00000000-0000-4000-8000-000000000001'

describe('builder session tenant lookup misses', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    process.env.JWT_SECRET = 'builder-session-tenant-miss-jwt-secret'
    mockTenantFindUnique.mockReset()
    mockUserFindUnique.mockReset().mockResolvedValue({ id: 'user-1', deletedAt: null })
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
  })

  afterEach(() => jest.restoreAllMocks())

  async function createSession() {
    const jwt = new JwtService()
    const token = await jwt.signAsync({ sub: 'user-1' }, { secret: process.env.JWT_SECRET })
    return new BuilderService(jwt, {} as never).createSession(`Bearer ${token}`, PROJECT_ID)
  }

  function rejection() {
    const line = warn.mock.calls.map(([message]) => String(message)).find((message) => message.includes('core_project_session_rejected'))
    return line ? JSON.parse(line) as Record<string, unknown> : undefined
  }

  it('returns 404 and logs reason "missing" when the project does not exist', async () => {
    mockTenantFindUnique.mockResolvedValue(null)
    await expect(createSession()).rejects.toBeInstanceOf(NotFoundException)
    expect(rejection()).toMatchObject({ projectId: PROJECT_ID, stage: 'tenant lookup', reason: 'missing' })
  })

  it('returns the same 404 and logs reason "owner_mismatch" for another user\'s project', async () => {
    mockTenantFindUnique.mockResolvedValue({ id: PROJECT_ID, ownerId: 'user-2', status: 'active', slug: 's', coreWorkspaceKey: null, creditWorkspaceId: 'user-2', owner: { plan: 'free', email: 'x', deletedAt: null } })
    await expect(createSession()).rejects.toThrow('Workspace not found.')
    const logged = rejection()
    expect(logged).toMatchObject({ reason: 'owner_mismatch' })
    expect(JSON.stringify(logged)).not.toContain('user-')
  })
})
