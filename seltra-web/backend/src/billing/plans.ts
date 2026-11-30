// Plan catalog. Prices live here (overridable by env), never scattered through routes or UI components.
// Credit allowances stay in common/credit-plan.ts (env-driven) until finalized against measured build costs.
export type PlanId = 'free' | 'pro'
export type BillingPeriod = 'monthly' | 'yearly'

export interface PlanPrice { period: BillingPeriod; amountMinor: number; currency: string }
export interface PlanDefinition {
  id: PlanId
  /** Value stored in User.plan, which the rest of the app already gates on. */
  userPlan: 'free' | 'premium'
  name: string
  prices: PlanPrice[]
  /** Pro includes domain transfer-in without a Seltra transfer service fee. */
  includesFreeTransferIn: boolean
}

function envMinor(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isInteger(value) && value > 0 ? value : fallback
}

export function getPlans(): PlanDefinition[] {
  return [
    { id: 'free', userPlan: 'free', name: 'Free', prices: [], includesFreeTransferIn: false },
    {
      id: 'pro', userPlan: 'premium', name: 'Pro', includesFreeTransferIn: true,
      prices: [
        { period: 'monthly', amountMinor: envMinor('SELTRA_PRO_MONTHLY_USD_MINOR', 1500), currency: 'USD' },
        { period: 'yearly', amountMinor: envMinor('SELTRA_PRO_YEARLY_USD_MINOR', 14400), currency: 'USD' },
      ],
    },
  ]
}

export function getPlan(id: string) {
  return getPlans().find((plan) => plan.id === id)
}

export function priceFor(plan: PlanDefinition, period: BillingPeriod) {
  return plan.prices.find((price) => price.period === period)
}

export function periodEnd(from: Date, period: BillingPeriod) {
  const end = new Date(from)
  if (period === 'yearly') end.setUTCFullYear(end.getUTCFullYear() + 1)
  else end.setUTCMonth(end.getUTCMonth() + 1)
  return end
}
