// Pure rules for the Plan direction cards (stage 3). The component only renders what these return.

import type { DesignDirection } from './direction-preview.ts'

export type BriefLike = {
  version: number
  directions?: DesignDirection[]
  selectedDirectionId?: string
  origin?: { request?: string }
} | null

export type DirectionsError = Error & { status?: number; code?: string; latestVersion?: number }

/** The two directions on screen: the newest ones not replaced (history stays in the brief). */
export function visibleDirections(brief: BriefLike): DesignDirection[] {
  return (brief?.directions ?? []).filter((d) => !d.superseded).slice(-2)
}

/**
 * When the cards may appear. A new app gets directions in Plan. An existing app keeps its design unless the
 * merchant explicitly chose "Rethink the design" (owner decision), or directions were already asked for.
 */
export function directionsAllowed(input: { isNewApp: boolean; rethinkRequested: boolean; brief: BriefLike }): boolean {
  return input.isNewApp || input.rethinkRequested || visibleDirections(input.brief).length > 0
}

/** "Show me another" replaces the direction the merchant did not choose; without a choice there is nothing to keep. */
export function anotherTarget(brief: BriefLike): DesignDirection | undefined {
  const shown = visibleDirections(brief)
  if (!brief?.selectedDirectionId || shown.length < 2) return undefined
  return shown.find((d) => d.id !== brief.selectedDirectionId)
}

/** Should the screen auto-propose on open? Only for a new app with an idea and no directions yet. */
export function shouldAutoPropose(input: { isNewApp: boolean; request: string; brief: BriefLike; alreadyTried: boolean }): boolean {
  return input.isNewApp && !input.alreadyTried && input.request.trim().length > 0 && visibleDirections(input.brief).length === 0
}

/** A brief that does not exist yet (a brand-new app) is not a failure. */
export function isMissingBrief(error: DirectionsError): boolean {
  return error?.status === 404 || error?.code === 'NOT_FOUND' || error?.code === 'BRIEF_NOT_FOUND' || /^not found\.?$/i.test(error?.message?.trim() ?? '')
}

/** Merchant-facing words for a failure, and whether the plan must be reloaded first. */
export function explainDirectionsError(error: DirectionsError): { message: string; reload: boolean } {
  switch (error.code) {
    case 'BRIEF_CONFLICT':
      return { message: 'The plan changed in another tab or by Seltra. Showing the latest version; try again.', reload: true }
    case 'DIRECTION_NOT_FOUND':
      return { message: 'That direction is no longer on the plan.', reload: true }
    case 'DIRECTIONS_TOO_SIMILAR':
      return { message: 'Seltra could not find two clearly different directions this time. Try again, or add a detail about the look you want.', reload: false }
    case 'DIRECTIONS_UNREADABLE':
      return { message: 'The design model returned something unusable. Try again.', reload: false }
    default:
      if (error.status === 402 || error.code === 'CREDIT_LIMIT') return { message: 'You are out of credits for this month. Top up to generate design directions.', reload: false }
      if (error.status === 429) return { message: 'Seltra is busy. Try again in a minute.', reload: false }
      if (error.name === 'TimeoutError' || error.name === 'AbortError') return { message: 'This took too long. Try again.', reload: false }
      if (error.code === 'CORE_NOT_READY') return { message: 'The builder is still connecting. Try again in a moment.', reload: false }
      // Never echo a raw server message to a merchant.
      return { message: 'Something went wrong. Try again.', reload: false }
  }
}

/**
 * What the design directions are drawn for: the merchant's original idea first, then what they added, oldest first.
 * A follow-up such as "add a gift set" means nothing without the idea it follows. Capped, keeping the idea and the
 * newest messages.
 */
export function directionRequest(userMessages: string[], max = 4000): string {
  const parts = userMessages.map((m) => m.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const unique = parts.filter((m, i) => parts.indexOf(m) === i)
  if (!unique.length) return ''
  const [idea, ...rest] = unique
  const kept: string[] = []
  let size = idea.length
  for (const message of [...rest].reverse()) {
    if (size + message.length + 2 > max) break
    kept.unshift(message)
    size += message.length + 2
  }
  return [idea.slice(0, max), ...kept].join('\n')
}
