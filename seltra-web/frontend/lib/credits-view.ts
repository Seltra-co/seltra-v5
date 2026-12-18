/** The one place the credit numbers shown to a merchant are worked out, so every screen says the same thing. */
export type CreditNumbers = { used: number; limit: number; balance?: number; held?: number; left?: number }

const round1 = (value: number) => Math.round(value * 10) / 10

/** What can still be used: the server's own "left", or spendable balance plus what a running build has set aside. */
export function creditsLeft(credits: CreditNumbers): number {
  if (typeof credits.left === 'number' && Number.isFinite(credits.left)) return Math.max(0, round1(credits.left))
  return Math.max(0, round1((credits.balance ?? Math.max(0, credits.limit - credits.used)) + (credits.held ?? 0)))
}

/** What was actually spent in this period (settled work only). Never inferred from what is left. */
export function creditsUsed(credits: CreditNumbers): number {
  return Math.max(0, round1(Math.min(credits.limit > 0 ? credits.limit : Infinity, credits.used)))
}
