import { deliveryRulesFromMessages, describeDeliveryRules, parseDeliveryRules, quoteDelivery } from '../storefront/delivery-rules'

describe('delivery rules', () => {
  it('reads a flat fee with a free-over threshold', () => {
    expect(parseDeliveryRules('GH₵ 30, free over GH₵ 300')).toMatchObject({ mode: 'flat', fee: 30, freeOver: 300 })
    expect(parseDeliveryRules('Flat fee of 25 cedis')).toMatchObject({ mode: 'flat', fee: 25 })
  })

  it('reads a fee per area, with an "elsewhere" fee', () => {
    const rules = parseDeliveryRules('Tamale 20, Accra 35, elsewhere 50')!
    expect(rules.mode).toBe('zones')
    expect(rules.zones?.map((zone) => [zone.label, zone.fee])).toEqual([['Tamale', 20], ['Accra', 35]])
    expect(rules.otherFee).toBe(50)
  })

  it('reads free delivery and pickup only, and ignores text with no price', () => {
    expect(parseDeliveryRules('We deliver for free')).toMatchObject({ mode: 'free' })
    expect(parseDeliveryRules('Pickup only')).toMatchObject({ mode: 'pickup' })
    expect(parseDeliveryRules('Flat fee, but free over a certain order amount')).toBeNull()
    expect(parseDeliveryRules('')).toBeNull()
  })

  it('quotes the fee for a basket', () => {
    const flat = parseDeliveryRules('GH₵ 30, free over GH₵ 300')!
    expect(quoteDelivery(flat, { subtotal: 35 })).toMatchObject({ fee: 30, freeApplied: false })
    expect(quoteDelivery(flat, { subtotal: 300 })).toMatchObject({ fee: 0, freeApplied: true })
    const zones = parseDeliveryRules('Tamale 20, Accra 35, elsewhere 50')!
    expect(quoteDelivery(zones, { subtotal: 40, town: 'Tamale' }).fee).toBe(20)
    expect(quoteDelivery(zones, { subtotal: 40, address: 'House 4, East Legon, Accra' }).fee).toBe(35)
    expect(quoteDelivery(zones, { subtotal: 40, town: 'Wa' }).fee).toBe(50)
    expect(quoteDelivery(parseDeliveryRules('Tamale 20, Accra 35')!, { subtotal: 40, town: 'Wa' }).fee).toBe(35)
    expect(quoteDelivery(null, { subtotal: 40 }).fee).toBe(0)
  })

  it('takes the merchant answer, not the example price in the question, and prefers the latest message', () => {
    const answers = [
      '- How do you want to charge for delivery across Ghana? Flat fee, but free over a certain order amount',
      '- What flat delivery fee do you want, and from what order amount should delivery be free? (e.g. "GH₵25, free over GH₵300") GH₵ 30, free over GH₵ 300',
      '- Should customers need an account to buy? No — quick checkout with just name, phone and address',
    ].join('\n')
    expect(deliveryRulesFromMessages([answers])).toMatchObject({ mode: 'flat', fee: 30, freeOver: 300 })
    expect(deliveryRulesFromMessages(['Please change delivery to GH₵ 40 flat', answers])).toMatchObject({ mode: 'flat', fee: 40 })
    expect(deliveryRulesFromMessages(['Add a product called Gift Set GH₵ 150'])).toBeNull()
  })

  it('describes the rules in one line', () => {
    expect(describeDeliveryRules(parseDeliveryRules('GH₵ 30, free over GH₵ 300'))).toBe('GH₵ 30 delivery, free over GH₵ 300')
  })
})
