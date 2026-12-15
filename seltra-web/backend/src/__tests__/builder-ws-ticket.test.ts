import { JwtService } from '@nestjs/jwt'
import { ForbiddenException, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'

const mockTenantFindUnique = jest.fn()
const mockUserFindUnique = jest.fn()
const mockTicketCreate = jest.fn()
const mockQueryRaw = jest.fn()

jest.mock('../db', () => ({
  prisma: {
    tenant: { findUnique: (...args: unknown[]) => mockTenantFindUnique(...args) },
    user: { findUnique: (...args: unknown[]) => mockUserFindUnique(...args) },
    coreWsTicket: { create: (...args: unknown[]) => mockTicketCreate(...args) },
    $queryRaw: (...args: unknown[]) => mockQueryRaw(...args),
  },
}))

import { BuilderService } from '../builder/builder.service'

const CORE_SECRET = 'ws-ticket-tests-core-token-secret-0123456789'
const TENANT_A = '00000000-0000-4000-8000-00000000000a'
const TENANT_B = '00000000-0000-4000-8000-00000000000b'

function tenant(id: string, ownerId: string) {
  return { id, ownerId, status: 'active', slug: `s-${id.slice(-1)}`, coreWorkspaceKey: `key${id.slice(-1)}`, creditWorkspaceId: ownerId, owner: { plan: 'free', email: 'x@example.test', deletedAt: null } }
}

describe('builder websocket tickets', () => {
  const jwt = new JwtService()
  let service: BuilderService

  beforeEach(() => {
    process.env.JWT_SECRET = 'ws-ticket-tests-jwt-secret'
    process.env.CORE_TOKEN_SECRET = CORE_SECRET
    mockTenantFindUnique.mockReset().mockImplementation(async ({ where }: { where: { id: string } }) =>
      where.id === TENANT_A ? tenant(TENANT_A, 'user-1') : where.id === TENANT_B ? tenant(TENANT_B, 'user-2') : null)
    mockUserFindUnique.mockReset().mockResolvedValue({ id: 'user-1', deletedAt: null })
    mockTicketCreate.mockReset().mockResolvedValue({})
    mockQueryRaw.mockReset()
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    service = new BuilderService(jwt, {} as never)
    jest.spyOn(service, 'entitlement').mockResolvedValue({
      active: true, engineApiKey: 'engine-key', creditWorkspaceId: 'user-1', userId: 'user-1',
      coreWorkspaceKey: 'keya', storeSlug: 's-a', email: 'x@example.test', plan: 'free',
    } as never)
  })

  afterEach(() => jest.restoreAllMocks())

  const bearer = async (sub: string) => `Bearer ${await jwt.signAsync({ sub }, { secret: process.env.JWT_SECRET })}`
  const signTicket = (payload: Record<string, unknown>, options: Record<string, unknown> = {}) =>
    jwt.signAsync(payload, { secret: CORE_SECRET, algorithm: 'HS256', issuer: 'seltra-api', audience: 'seltra-core-ws', expiresIn: '30s', ...options })

  it('refuses to issue a ticket for another user\'s tenant (cross-tenant)', async () => {
    await expect(service.createWsTicket(await bearer('user-1'), TENANT_B)).rejects.toBeInstanceOf(ForbiddenException)
    expect(mockTicketCreate).not.toHaveBeenCalled()
  })

  it('refuses a Core session token minted for a different tenant', async () => {
    const foreignSession = await jwt.signAsync(
      { workspaceId: TENANT_B, coreWorkspaceKey: 'keyb' },
      { secret: CORE_SECRET, algorithm: 'HS256', issuer: 'seltra-api', audience: 'seltra-core', subject: 'user-1', expiresIn: '10m' },
    )
    await expect(service.createWsTicket(await bearer('user-1'), TENANT_A, foreignSession)).rejects.toBeInstanceOf(UnauthorizedException)
    expect(mockTicketCreate).not.toHaveBeenCalled()
  })

  it('issues a 30s single-use ticket bound to the owned tenant and redeems it once', async () => {
    const coreSession = await jwt.signAsync(
      { workspaceId: TENANT_A, coreWorkspaceKey: 'keya' },
      { secret: CORE_SECRET, algorithm: 'HS256', issuer: 'seltra-api', audience: 'seltra-core', subject: 'user-1', expiresIn: '10m' },
    )
    const { ticket, expiresIn } = await service.createWsTicket(await bearer('user-1'), TENANT_A, coreSession)
    expect(expiresIn).toBe(30)
    const row = mockTicketCreate.mock.calls[0][0].data as { jti: string; tenantId: string; expiresAt: Date }
    expect(row.tenantId).toBe(TENANT_A)
    expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(30_000)

    mockQueryRaw.mockResolvedValueOnce([{ tenantId: TENANT_A }])
    await expect(service.redeemWsTicket(ticket)).resolves.toMatchObject({ workspaceId: TENANT_A, userId: 'user-1' })

    // Replay: the atomic UPDATE ... WHERE "usedAt" IS NULL claims no row the second time.
    mockQueryRaw.mockResolvedValueOnce([])
    await expect(service.redeemWsTicket(ticket)).rejects.toBeInstanceOf(UnauthorizedException)
  })

  it('rejects an expired ticket before touching the ticket table', async () => {
    const expired = await signTicket({ workspaceId: TENANT_A, jti: 'jti-expired' }, { expiresIn: -5 })
    await expect(service.redeemWsTicket(expired)).rejects.toBeInstanceOf(UnauthorizedException)
    expect(mockQueryRaw).not.toHaveBeenCalled()
  })

  it('rejects malformed, wrongly-signed and wrong-audience tickets', async () => {
    const wrongSecret = await jwt.signAsync({ workspaceId: TENANT_A, jti: 'j1' }, { secret: 'another-secret-that-is-long-enough-000000', issuer: 'seltra-api', audience: 'seltra-core-ws', expiresIn: '30s' })
    const sessionAudience = await signTicket({ workspaceId: TENANT_A, jti: 'j2' }, { audience: 'seltra-core' })
    for (const bad of ['not-a-jwt', wrongSecret, sessionAudience]) {
      await expect(service.redeemWsTicket(bad)).rejects.toBeInstanceOf(UnauthorizedException)
    }
    expect(mockQueryRaw).not.toHaveBeenCalled()
  })

  it('rejects a ticket whose stored tenant differs from its claim (cross-tenant redemption)', async () => {
    const ticket = await signTicket({ workspaceId: TENANT_A, jti: 'jti-cross' })
    mockQueryRaw.mockResolvedValueOnce([{ tenantId: TENANT_B }])
    await expect(service.redeemWsTicket(ticket)).rejects.toBeInstanceOf(UnauthorizedException)
  })

  it('answers 503 and leaves the ticket unclaimed when the Engine key lookup fails, so Core can retry it', async () => {
    const ticket = await signTicket({ workspaceId: TENANT_A, jti: 'jti-busy' })
    jest.spyOn(service, 'entitlement').mockRejectedValueOnce(new Error('Transaction API error: Unable to start a transaction in the given time.'))
    await expect(service.redeemWsTicket(ticket)).rejects.toBeInstanceOf(ServiceUnavailableException)
    expect(mockQueryRaw).not.toHaveBeenCalled()

    mockQueryRaw.mockResolvedValueOnce([{ tenantId: TENANT_A }])
    await expect(service.redeemWsTicket(ticket)).resolves.toMatchObject({ workspaceId: TENANT_A })
  })

  it('answers 503, not "invalid ticket", when the database fails while claiming', async () => {
    const ticket = await signTicket({ workspaceId: TENANT_A, jti: 'jti-db' })
    mockQueryRaw.mockRejectedValueOnce(new Error('Timed out fetching a new connection from the connection pool.'))
    await expect(service.redeemWsTicket(ticket)).rejects.toBeInstanceOf(ServiceUnavailableException)
  })

  it('still refuses an inactive workspace with 403', async () => {
    const ticket = await signTicket({ workspaceId: TENANT_A, jti: 'jti-inactive' })
    jest.spyOn(service, 'entitlement').mockResolvedValueOnce({ active: false, reason: 'workspace_inactive' } as never)
    await expect(service.redeemWsTicket(ticket)).rejects.toBeInstanceOf(ForbiddenException)
    expect(mockQueryRaw).not.toHaveBeenCalled()
  })
})
