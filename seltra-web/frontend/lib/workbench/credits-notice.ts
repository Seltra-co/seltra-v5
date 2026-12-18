import { creditsLeft } from '../credits-view'

export type CreditsForNotice = {
  used: number; limit: number; balance?: number; held?: number; left?: number
  monthlyCap?: number; monthlyRemaining?: number; estimates?: { edit: number }
}

/**
 * Whether the phone layout should say something about credits, and how loudly.
 * 'empty': not enough for even a small change. 'low': a fifth of the allowance or less.
 */
export function creditsNotice(credits: CreditsForNotice | null | undefined): { kind: 'empty' | 'low'; left: number; monthSpent: boolean } | null {
  if (!credits) return null
  // What a running build has set aside is not spent yet.
  const left = creditsLeft(credits)
  const empty = left <= 0 || left < (credits.estimates?.edit ?? 0)
  if (!empty && left > credits.limit * 0.2) return null
  return { kind: empty ? 'empty' : 'low', left, monthSpent: empty && credits.monthlyCap !== undefined && credits.monthlyRemaining === 0 }
}
