import { BadRequestException } from '@nestjs/common'

const WORK_LABELS = new Set(['Founder', 'Store operator', 'Marketer', 'Developer', 'Other'])
const APPEARANCE_VALUES: Record<string, ReadonlySet<string>> = {
  theme: new Set(['system', 'light', 'dark']),
  font: new Set(['Poppins', 'Inter', 'System']),
  textSize: new Set(['Small', 'Medium', 'Large']),
  width: new Set(['Narrow', 'Medium', 'Wide']),
  motion: new Set(['System', 'Reduced']),
  language: new Set(['English', 'French', 'Arabic']),
  zoom: new Set(['90', '100', '110', '125']),
}
const APPEARANCE_BOOLEAN_VALUES = new Set(['responseAlerts', 'mentionAlerts', 'commentAlerts', 'shareAlerts'])

export type DashboardPreferencePatch = {
  workLabel?: string
  notifyChat?: boolean
  /** Set once the merchant opens the WhatsApp community invite; the sidebar then shows another card for good. */
  communityJoined?: true
  appearance?: Record<string, string | boolean>
  privacy?: { allowAiTraining?: boolean }
}

/**
 * "Help improve our AI agents and models" is on by default. Only Pro (plan 'premium') can turn it off; on Free it is
 * always on, and a Pro user who returns to Free is opted back in.
 */
export function canOptOutOfAiTraining(plan: string | null | undefined) {
  return plan === 'premium'
}

export function effectiveAllowAiTraining(plan: string | null | undefined, preferences: unknown) {
  if (!canOptOutOfAiTraining(plan)) return true
  const privacy = preferences && typeof preferences === 'object' && !Array.isArray(preferences)
    ? (preferences as Record<string, unknown>).privacy
    : undefined
  const stored = privacy && typeof privacy === 'object' && !Array.isArray(privacy)
    ? (privacy as Record<string, unknown>).allowAiTraining
    : undefined
  return stored === false ? false : true
}

/** The preferences object sent to the browser, with the AI training choice resolved for the user's plan. */
export function publicPreferences(plan: string | null | undefined, preferences: unknown) {
  const base = preferences && typeof preferences === 'object' && !Array.isArray(preferences) ? preferences as Record<string, unknown> : {}
  const privacy = base.privacy && typeof base.privacy === 'object' && !Array.isArray(base.privacy) ? base.privacy as Record<string, unknown> : {}
  return {
    ...base,
    privacy: { ...privacy, allowAiTraining: effectiveAllowAiTraining(plan, base), canOptOutOfAiTraining: canOptOutOfAiTraining(plan) },
  }
}

export function dashboardPreferencePatch(input: unknown): DashboardPreferencePatch {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Invalid dashboard preferences')
  const source = input as Record<string, unknown>
  const result: DashboardPreferencePatch = {}

  if ('workLabel' in source) {
    if (typeof source.workLabel !== 'string' || !WORK_LABELS.has(source.workLabel)) throw new BadRequestException('Invalid work label')
    result.workLabel = source.workLabel
  }
  if ('notifyChat' in source) {
    if (typeof source.notifyChat !== 'boolean') throw new BadRequestException('Invalid notification preference')
    result.notifyChat = source.notifyChat
  }
  if ('communityJoined' in source) {
    // One-way: joining cannot be undone from the dashboard, so only true is accepted.
    if (source.communityJoined !== true) throw new BadRequestException('Invalid community preference')
    result.communityJoined = true
  }
  if ('privacy' in source) {
    if (!source.privacy || typeof source.privacy !== 'object' || Array.isArray(source.privacy)) {
      throw new BadRequestException('Invalid privacy preferences')
    }
    const privacy = source.privacy as Record<string, unknown>
    const normalized: { allowAiTraining?: boolean } = {}
    if ('allowAiTraining' in privacy) {
      if (typeof privacy.allowAiTraining !== 'boolean') throw new BadRequestException('Invalid AI training preference')
      normalized.allowAiTraining = privacy.allowAiTraining
    }
    if (Object.keys(normalized).length !== Object.keys(privacy).length || Object.keys(normalized).length === 0) {
      throw new BadRequestException('Unknown or empty privacy preferences')
    }
    result.privacy = normalized
  }
  if ('appearance' in source) {
    if (!source.appearance || typeof source.appearance !== 'object' || Array.isArray(source.appearance)) {
      throw new BadRequestException('Invalid appearance preferences')
    }
    const appearance = source.appearance as Record<string, unknown>
    const normalized: Record<string, string | boolean> = {}
    for (const [key, allowedValues] of Object.entries(APPEARANCE_VALUES)) {
      if (!(key in appearance)) continue
      const value = appearance[key]
      if (typeof value !== 'string' || !allowedValues.has(value)) {
        throw new BadRequestException(`Invalid appearance preference: ${key}`)
      }
      normalized[key] = value
    }
    for (const key of APPEARANCE_BOOLEAN_VALUES) {
      if (!(key in appearance)) continue
      const value = appearance[key]
      if (typeof value !== 'boolean') throw new BadRequestException(`Invalid appearance preference: ${key}`)
      normalized[key] = value
    }
    if (Object.keys(normalized).length !== Object.keys(appearance).length) {
      throw new BadRequestException('Unknown appearance preference')
    }
    result.appearance = normalized
  }
  if (Object.keys(result).length !== Object.keys(source).length || Object.keys(result).length === 0) {
    throw new BadRequestException('Unknown or empty dashboard preferences')
  }
  return result
}
