export type ModelRole = 'reasoning' | 'default' | 'fast' | 'vision' | 'image'

export function modelFor(role: ModelRole): { model: string; fallback?: string } {
  const key = role === 'default' ? 'AI_MODEL_DEFAULT' : `AI_MODEL_${role.toUpperCase()}`
  return {
    model: process.env[key] ?? '',
    fallback: process.env[`${key}_FALLBACK`] || undefined,
  }
}

export function roleTokenWeight(role: ModelRole) {
  const key = `CREDIT_WEIGHT_${role.toUpperCase()}`
  const value = Number(process.env[key] ?? 1)
  return Number.isFinite(value) && value >= 0 ? value : 1
}

/**
 * Fraction of the normal input price charged for input the model served from its prompt cache.
 * Providers bill cached input at a fraction of the normal rate, and a long agent run re-sends a large
 * history every step, mostly from cache, so charging it at full price makes builds far dearer than
 * they cost. Clamped to [0, 1]; 1 restores the old behaviour. Override with CACHED_INPUT_CREDIT_RATE.
 */
export function cachedInputCreditRate(): number {
  const value = Number(process.env.CACHED_INPUT_CREDIT_RATE ?? 0.1)
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.1
}

/** Input tokens as billed: uncached at full price plus cached at the cached rate (rounded up). */
export function billableInputTokens(tokensIn: number, cachedTokensIn = 0): number {
  const total = Math.max(0, Math.floor(tokensIn))
  const cached = Math.min(total, Math.max(0, Math.floor(cachedTokensIn)))
  return total - cached + Math.ceil(cached * cachedInputCreditRate())
}

export function creditCost(tokensIn: number, tokensOut: number, role: ModelRole) {
  const minimum = Math.max(1, Number(process.env.CREDITS_MIN_CHARGE_PER_CALL ?? 1) || 1)
  const weight = roleTokenWeight(role)
  const metered = Math.ceil(((Math.max(0, tokensIn) + Math.max(0, tokensOut)) / 1000) * weight)
  return Math.max(minimum, metered)
}
