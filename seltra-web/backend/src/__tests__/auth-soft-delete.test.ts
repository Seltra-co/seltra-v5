import { UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'

jest.mock('../db', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
    $transaction: jest.fn(),
  },
}))

jest.mock('../store/workspace-cleanup', () => ({
  revokeCoreWorkspaceAccess: jest.fn().mockResolvedValue(undefined),
}))

import { prisma } from '../db'
import { AuthService } from '../auth/auth.service'
import { resolveUserIdFromAuthorization } from '../auth/resolve-user'
import { revokeCoreWorkspaceAccess } from '../store/workspace-cleanup'

const mockJwtService = {
  verifyAsync: jest.fn().mockResolvedValue({ sub: 'user-1' }),
} as unknown as JwtService

const transactionClient = {
  user: { updateMany: jest.fn() },
  refreshToken: { updateMany: jest.fn() },
  tenant: { findMany: jest.fn() },
}

describe('account soft deletion', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockJwtService.verifyAsync = jest.fn().mockResolvedValue({ sub: 'user-1' })
    transactionClient.user.updateMany.mockResolvedValue({ count: 1 })
    transactionClient.refreshToken.updateMany.mockResolvedValue({ count: 2 })
    transactionClient.tenant.findMany.mockResolvedValue([{ id: 'tenant-1' }])
    ;(revokeCoreWorkspaceAccess as jest.Mock).mockResolvedValue(undefined)
  })

  it('marks the account deleted and revokes its active refresh tokens in one transaction', async () => {
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'user-1', deletedAt: null })
    ;(prisma.$transaction as jest.Mock).mockImplementation((operation: (tx: typeof transactionClient) => Promise<unknown>) => operation(transactionClient))
    const auth = new AuthService(mockJwtService, {} as never, {} as never)

    await expect(auth.softDeleteAccount('valid-token')).resolves.toEqual({ success: true })

    const deletedAt = transactionClient.user.updateMany.mock.calls[0][0].data.deletedAt
    expect(transactionClient.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', deletedAt: null },
      data: { deletedAt: expect.any(Date) },
    })
    expect(transactionClient.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: deletedAt },
    })
    expect(revokeCoreWorkspaceAccess).toHaveBeenCalledWith(['tenant-1'])
  })

  it('rejects bearer tokens for deleted accounts', async () => {
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'user-1', deletedAt: new Date() })

    await expect(resolveUserIdFromAuthorization('Bearer valid-token', mockJwtService))
      .rejects.toBeInstanceOf(UnauthorizedException)
  })

  it('does not allow a deleted account to sign in with a password', async () => {
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'user-1',
      deletedAt: new Date(),
      passwordHash: 'unused',
    })
    const auth = new AuthService(mockJwtService, {} as never, {} as never)

    await expect(auth.signin({ email: 'merchant@example.com', password: 'StrongPass1' }, '127.0.0.1'))
      .rejects.toThrow('No account for this email. Sign up to continue.')
  })
})
