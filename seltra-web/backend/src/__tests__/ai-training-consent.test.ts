const mockDb = { user: { findUnique: jest.fn(), update: jest.fn() } }
jest.mock('../db', () => ({ get prisma() { return mockDb } }))
jest.mock('../auth/resolve-user', () => ({ resolveUserIdFromAuthorization: jest.fn(async () => 'u1') }))

import { ForbiddenException } from '@nestjs/common'
import { canOptOutOfAiTraining, effectiveAllowAiTraining, publicPreferences } from '../auth/dashboard-preferences'

describe('AI training consent', () => {
  it('is on by default for every plan', () => {
    expect(effectiveAllowAiTraining('free', {})).toBe(true)
    expect(effectiveAllowAiTraining('premium', {})).toBe(true)
    expect(effectiveAllowAiTraining('premium', null)).toBe(true)
  })

  it('cannot be turned off on Free, even if an old choice was saved', () => {
    expect(canOptOutOfAiTraining('free')).toBe(false)
    expect(canOptOutOfAiTraining(undefined)).toBe(false)
    expect(effectiveAllowAiTraining('free', { privacy: { allowAiTraining: false } })).toBe(true)
  })

  it('can be turned off on Pro', () => {
    expect(canOptOutOfAiTraining('premium')).toBe(true)
    expect(effectiveAllowAiTraining('premium', { privacy: { allowAiTraining: false } })).toBe(false)
  })

  it('tells the browser the resolved choice and whether it may change it', () => {
    expect(publicPreferences('free', { workLabel: 'Founder', privacy: { allowAiTraining: false } })).toEqual({
      workLabel: 'Founder',
      privacy: { allowAiTraining: true, canOptOutOfAiTraining: false },
    })
    expect(publicPreferences('premium', { privacy: { allowAiTraining: false } }).privacy).toEqual({ allowAiTraining: false, canOptOutOfAiTraining: true })
  })
})

describe('saving the AI training choice', () => {
  // Load the service after the mocks so its prisma and auth helpers are the fakes above.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const authModule = require('../auth/auth.service')
  const service = Object.create(authModule.AuthService.prototype) as { updateDashboardPreferences: (token: string, input: unknown) => Promise<{ preferences: { privacy: Record<string, boolean> } }>; jwtService: unknown }
  service.jwtService = {}

  beforeEach(() => {
    jest.clearAllMocks()
    mockDb.user.update.mockImplementation(async ({ data }: { data: { preferences: unknown } }) => ({ preferences: data.preferences }))
  })

  it('refuses to turn it off for a Free user and saves nothing', async () => {
    mockDb.user.findUnique.mockResolvedValue({ plan: 'free', preferences: {} })
    await expect(service.updateDashboardPreferences('t', { privacy: { allowAiTraining: false } })).rejects.toBeInstanceOf(ForbiddenException)
    expect(mockDb.user.update).not.toHaveBeenCalled()
  })

  it('lets a Pro user turn it off and back on', async () => {
    mockDb.user.findUnique.mockResolvedValue({ plan: 'premium', preferences: {} })
    const off = await service.updateDashboardPreferences('t', { privacy: { allowAiTraining: false } })
    expect(off.preferences.privacy).toEqual({ allowAiTraining: false, canOptOutOfAiTraining: true })
    const on = await service.updateDashboardPreferences('t', { privacy: { allowAiTraining: true } })
    expect(on.preferences.privacy.allowAiTraining).toBe(true)
  })
})
