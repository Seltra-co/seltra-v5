export type CreditsForNotice = {
  used: number; limit: number; balance?: number; held?: number
  monthlyCap?: number; monthlyRemaining?: number; estimates?: { edit: number }
}

/**
 * Whether the phone layout should say something about credits, and how loudly.
 * 'empty': not enough for even a small change. 'low': a fifth of the allowance or less.
 */
export function creditsNotice(credits: CreditsForNotice | null | undefined): { kind: 'empty' | 'low'; left: number; monthSpent: boolean } | null {
  if (!credits) return null
  // What a running build has set aside is not spent yet.
  const left = Math.round(((credits.balance ?? Math.max(0, credits.limit - credits.used)) + (credits.held ?? 0)) * 10) / 10
  const empty = left <= 0 || left < (credits.estimates?.edit ?? 0)
  if (!empty && left > credits.limit * 0.2) return null
  return { kind: empty ? 'empty' : 'low', left, monthSpent: empty && credits.monthlyCap !== undefined && credits.monthlyRemaining === 0 }
}
