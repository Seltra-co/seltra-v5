import { BadRequestException } from '@nestjs/common'
import { dashboardPreferencePatch } from '../auth/dashboard-preferences'

describe('dashboardPreferencePatch', () => {
  it('accepts supported dashboard preferences', () => {
    expect(dashboardPreferencePatch({
      workLabel: 'Developer',
      notifyChat: true,
      appearance: { theme: 'light', font: 'Inter', zoom: '110', responseAlerts: true },
      privacy: { allowAiTraining: true },
    })).toEqual({
      workLabel: 'Developer',
      notifyChat: true,
      appearance: { theme: 'light', font: 'Inter', zoom: '110', responseAlerts: true },
      privacy: { allowAiTraining: true },
    })
  })

  it('rejects unknown preference fields instead of persisting arbitrary data', () => {
    expect(() => dashboardPreferencePatch({ emailAlerts: true })).toThrow(BadRequestException)
    expect(() => dashboardPreferencePatch({ appearance: { token: 'secret' } })).toThrow(BadRequestException)
    expect(() => dashboardPreferencePatch({ privacy: { shareAllChats: true } })).toThrow(BadRequestException)
  })

  it('rejects invalid values and empty patches', () => {
    expect(() => dashboardPreferencePatch({ workLabel: 'Admin' })).toThrow(BadRequestException)
    expect(() => dashboardPreferencePatch({ appearance: { zoom: '200' } })).toThrow(BadRequestException)
    expect(() => dashboardPreferencePatch({ privacy: { allowAiTraining: 'yes' } })).toThrow(BadRequestException)
    expect(() => dashboardPreferencePatch({})).toThrow(BadRequestException)
  })
})

describe('community joined preference', () => {
  it('accepts only true, once set by the dashboard', () => {
    expect(dashboardPreferencePatch({ communityJoined: true })).toEqual({ communityJoined: true })
    expect(() => dashboardPreferencePatch({ communityJoined: false })).toThrow()
    expect(() => dashboardPreferencePatch({ communityJoined: 'yes' })).toThrow()
  })
})
