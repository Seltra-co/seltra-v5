import { UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { prisma } from '../db'

export async function resolveUserIdFromAuthorization(
  authorization: string | undefined,
  jwtService: JwtService,
  required = true,
): Promise<string | null> {
  const token = authorization?.replace(/^Bearer\s+/i, '')?.trim()
  if (!token) {
    if (required) throw new UnauthorizedException('Missing bearer token')
    return null
  }

  let payload: { sub?: string }
  try {
    payload = await jwtService.verifyAsync<{ sub?: string }>(token, {
      secret: process.env.JWT_SECRET || 'change-me',
    })
  } catch {
    if (required) throw new UnauthorizedException('Invalid bearer token')
    return null
  }

  if (!payload?.sub) {
    if (required) throw new UnauthorizedException('Invalid bearer token')
    return null
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, deletedAt: true },
  })
  if (!user || user.deletedAt) {
    if (required) throw new UnauthorizedException('Account is unavailable')
    return null
  }

  return user.id
}
