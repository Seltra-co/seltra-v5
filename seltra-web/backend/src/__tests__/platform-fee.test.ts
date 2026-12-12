import { feeMode, platformFeeRecord, splitPayment } from '../payment/platform-fee'

describe('Seltra percentage on a payment', () => {
  it('takes 2% and leaves the rest to the merchant', () => {
    const split = splitPayment(305, '2')
    expect(split.fee.toString()).toBe('6.1')
    expect(split.merchantAmount.toString()).toBe('298.9')
  })

  it('always adds back up to what the customer paid', () => {
    for (let pesewas = 1; pesewas <= 20_000; pesewas += 7) {
      const { gross, fee, merchantAmount } = splitPayment(pesewas / 100, '2')
      expect(fee.decimalPlaces()).toBeLessThanOrEqual(2)
      expect(fee.plus(merchantAmount).equals(gross)).toBe(true)
    }
  })

  it('counts a fee as collected money only outside the sandbox', () => {
    expect(feeMode({ MOOLRE_SANDBOX: 'true' })).toBe('sandbox')
    expect(feeMode({ MOOLRE_SANDBOX: 'false' })).toBe('live')
    const split = splitPayment(100, 2)
    expect(platformFeeRecord({ orderId: 'o', tenantId: 't', split, mode: 'sandbox' }).status).toBe('sandbox')
    expect(platformFeeRecord({ orderId: 'o', tenantId: 't', split, mode: 'live' }).status).toBe('collected')
  })
})
