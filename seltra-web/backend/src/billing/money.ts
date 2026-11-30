// Integer minor-unit money helpers. Never use floats for amounts.
const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'XAF', 'XOF', 'RWF', 'UGX'])

export function minorExponent(currency: string) {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? 0 : 2
}

/** "12.50" -> 1250 (string parsing, no floating point). */
export function decimalToMinor(value: string, currency: string): number {
  const exp = minorExponent(currency)
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim())
  if (!match) throw new Error(`Invalid amount: ${value}`)
  const frac = (match[2] ?? '').padEnd(exp, '0')
  if (frac.length > exp && /[1-9]/.test(frac.slice(exp))) throw new Error(`Too many decimals for ${currency}: ${value}`)
  return Number(match[1]) * 10 ** exp + (exp ? Number(frac.slice(0, exp)) : 0)
}

/** 1250 -> "12.50" */
export function minorToDecimal(minor: number, currency: string): string {
  const exp = minorExponent(currency)
  if (exp === 0) return String(minor)
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(minor)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** Seltra commission in basis points of the base price, rounded half up in minor units (integer math). */
export function commissionMinor(baseMinor: number, basisPoints = 100): number {
  return Math.floor((baseMinor * basisPoints + 5_000) / 10_000)
}

export function priceDomain(baseMinor: number, taxesAndFeesMinor = 0, basisPoints = 100) {
  const commission = commissionMinor(baseMinor, basisPoints)
  return { baseMinor, commissionMinor: commission, taxesAndFeesMinor, totalMinor: baseMinor + commission + taxesAndFeesMinor }
}
