//backend/src/common/credit-plan.ts
/**
 * Credit policy.
 *
 * Merchants see "AI credits" (Free: "5 AI credits daily, resetting at 12am UTC"). Internally the ledger
 * meters in integer units of about 1,000 weighted tokens (see ai/model-router.ts). One merchant credit
 * is SELTRA_UNITS_PER_CREDIT units (default 200, about US$0.06 of inference at Nov 2026 prices), sized
 * from measured builds so a complete first build (p95 ~3.1 credits, max seen ~4.3) fits in one day's
 * Free allowance. See docs/AI/SELTRA-CREDIT-ECONOMICS.md for the measurements and simulation.
 *
 * - Free: a daily grant that resets at 00:00 UTC and does not roll over, with a monthly cap on the
 *   total granted so daily credits cannot be accumulated or farmed.
 * - Pro: one shared monthly pool for all of the user's projects (the ledger is per user, not per project),
 *   reset at the start of each UTC calendar month.
 *
 * All amounts are environment-driven so the owner can tune them without a deploy of new code.
 */
export const TOKENS_PER_CREDIT = 1_000

export type CreditPeriod = 'day' | 'month'
export type CreditPolicy = {
  plan: 'free' | 'premium'
  period: CreditPeriod
  /** Nominal grant per period, in internal units. */
  allowance: number
  /** Free only: most units that may be granted in one UTC calendar month. */
  monthlyCapUnits?: number
}

function positive(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : fallback
}

export function unitsPerCredit() {
  return Math.max(1, Math.floor(positive('SELTRA_UNITS_PER_CREDIT', 200)))
}

export function creditsToUnits(credits: number) {
  return Math.round(credits * unitsPerCredit())
}

/** Merchant-facing credits, rounded to one decimal place. */
export function toUserCredits(units: number) {
  return Math.round((units / unitsPerCredit()) * 10) / 10
}

export function creditPolicyForPlan(plan?: string | null): CreditPolicy {
  if (plan === 'premium' || plan === 'pro') {
    return { plan: 'premium', period: 'month', allowance: creditsToUnits(positive('PRO_MONTHLY_CREDITS', 100)) }
  }
  return {
    plan: 'free',
    period: 'day',
    allowance: creditsToUnits(positive('FREE_DAILY_CREDITS', 5)),
    monthlyCapUnits: creditsToUnits(positive('FREE_MONTHLY_CREDIT_CAP', 30)),
  }
}

/** Nominal allowance for one period, in internal units. */
export function creditAllowanceForPlan(plan?: string | null) {
  return creditPolicyForPlan(plan).allowance
}

/** Credits a build or edit must be able to hold before it starts, in internal units. */
export function runStartMinimumUnits(kind: 'first_build' | 'edit') {
  return kind === 'first_build'
    ? creditsToUnits(positive('FIRST_BUILD_MIN_CREDITS', 4))
    : creditsToUnits(positive('RUN_MIN_CREDITS', 0.5))
}

export function utcMonthStart(from = new Date()) {
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1))
}

/** Start of the current credit period: midnight UTC today, or the 1st of the month for monthly plans. */
export function currentUtcCreditPeriodStart(from = new Date(), period: CreditPeriod = 'day') {
  if (period === 'month') return utcMonthStart(from)
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()))
}

export function nextUtcCreditReset(from = new Date(), period: CreditPeriod = 'day') {
  if (period === 'month') return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1))
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + 1))
}

export function isCreditWindowExpired(startedAt: Date, now = new Date(), period: CreditPeriod = 'day') {
  if (period === 'month') return utcMonthStart(startedAt).getTime() < utcMonthStart(now).getTime()
  return Date.UTC(startedAt.getUTCFullYear(), startedAt.getUTCMonth(), startedAt.getUTCDate()) <
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
}

/** The credit numbers the merchant UI shows, all in merchant credits. */
/**
 * `periodUsedUnits` is what the ledger says was spent this period. Without it, "used" is inferred from the balance,
 * which reads 0 whenever a top-up has lifted the balance above the period's allowance.
 */
export function creditSummary(account: { balance: number; windowAllowance: number; plan: string }, monthGrantedUnits?: number, periodUsedUnits?: number, heldUnits = 0) {
  const policy = creditPolicyForPlan(account.plan)
  const usedUnits = periodUsedUnits !== undefined
    ? Math.max(0, periodUsedUnits)
    : Math.max(0, account.windowAllowance - Math.min(account.balance, account.windowAllowance))
  return {
    used: toUserCredits(usedUnits),
    limit: toUserCredits(account.windowAllowance),
    balance: toUserCredits(account.balance),
    // What the merchant can still use: spendable now plus what a running build has set aside and will give back.
    // Every screen shows this one number as "left", so the sidebar, billing and plans always agree.
    left: toUserCredits(Math.max(0, account.balance) + Math.max(0, heldUnits)),
    // Set aside by work still running: not spent, and what is not used comes back.
    held: toUserCredits(Math.max(0, heldUnits)),
    resetsAt: nextUtcCreditReset(new Date(), policy.period).toISOString(),
    period: policy.period,
    plan: account.plan,
    ...(policy.monthlyCapUnits !== undefined
      ? {
          monthlyCap: toUserCredits(policy.monthlyCapUnits),
          ...(monthGrantedUnits !== undefined ? { monthlyRemaining: toUserCredits(Math.max(0, policy.monthlyCapUnits - monthGrantedUnits)) } : {}),
        }
      : {}),
    estimates: {
      firstBuild: toUserCredits(runStartMinimumUnits('first_build')),
      edit: toUserCredits(runStartMinimumUnits('edit')),
    },
  }
}
