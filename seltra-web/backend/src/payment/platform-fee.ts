//seltra-web/backend/src/payment/platform-fee.ts
// How one customer payment splits between the merchant and Seltra, and whether real money moved.
//
// Every payment is collected into Seltra's single general wallet, so Seltra's percentage is already there the moment
// the customer pays: nothing is transferred. The merchant's ledger says how much of the wallet is theirs, and
// PlatformFee says how much is Seltra's, until operations moves those amounts to Seltra's bank account.
import { Prisma } from '@prisma/client'

export type FeeMode = 'sandbox' | 'live'

/** The fee is rounded to pesewas first and the merchant gets the rest, so the two always add up to what was paid. */
export function splitPayment(grossInput: Prisma.Decimal | number, percentInput: string | number | undefined) {
  const gross = new Prisma.Decimal(grossInput)
  const percent = new Prisma.Decimal(percentInput || 0)
  const fee = gross.mul(percent).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  return { gross, percent, fee, merchantAmount: gross.minus(fee) }
}

export function feeMode(env: NodeJS.ProcessEnv = process.env): FeeMode {
  if ((env.PAYMENT_PROVIDER || 'moolre') === 'paystack') {
    return (env.PAYSTACK_SECRET_KEY || '').startsWith('sk_live_') ? 'live' : 'sandbox'
  }
  return env.MOOLRE_SANDBOX === 'true' ? 'sandbox' : 'live'
}

/** `collected` is real money held in the wallet for Seltra; a sandbox fee is recorded but is not money. */
export function platformFeeRecord(input: { orderId: string; tenantId: string; split: ReturnType<typeof splitPayment>; reference?: string; mode?: FeeMode }) {
  const mode = input.mode ?? feeMode()
  return {
    orderId: input.orderId,
    tenantId: input.tenantId,
    grossAmount: input.split.gross,
    feePercent: input.split.percent,
    feeAmount: input.split.fee,
    merchantAmount: input.split.merchantAmount,
    currency: 'GHS',
    mode,
    status: mode === 'live' ? 'collected' : 'sandbox',
    reference: input.reference ?? null,
  }
}
