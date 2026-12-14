import { buildOverview, buildSuggestions, pctChange, type OrderRow } from '../insights/insights-calc'

const now = new Date('2026-12-12T15:00:00Z')
const order = (iso: string, total: number, fee = 0, status = 'pending', items: OrderRow['items'] = []): OrderRow => ({
  createdAt: new Date(iso), totalAmount: total, merchantAmount: total - fee, seltraFee: fee, status, items,
})
const input = { range: '7d' as const, now, customers: [], awaitingPayment: 0 }

describe('insights-calc', () => {
  it('pctChange never fakes a 0%', () => {
    expect(pctChange(10, 0)).toBeNull()
    expect(pctChange(0, 0)).toBe(0)
    expect(pctChange(150, 100)).toBe(50)
    expect(pctChange(50, 100)).toBe(-50)
  })

  it('counts only today for today and uses net amounts', () => {
    const o = buildOverview([order('2026-12-12T09:00:00Z', 100, 2), order('2026-12-11T09:00:00Z', 50, 1), order('2026-12-01T09:00:00Z', 500, 10)], input)
    expect(o.revenue.today).toBe(98)
    expect(o.revenue.yesterday).toBe(49)
    expect(o.revenue.todayChangePct).toBe(100)
    expect(o.revenue.period).toBe(147)
    expect(o.revenue.seltraFees).toBe(3)
    expect(o.series).toHaveLength(7)
    expect(o.series[6].revenue).toBe(98)
  })

  it('compares with the previous period and ranks products', () => {
    const items = [{ productId: 'a', productName: 'Bag', quantity: 2, price: 30 }]
    const o = buildOverview([order('2026-12-10T09:00:00Z', 60, 0, 'pending', items), order('2026-12-03T09:00:00Z', 30)], input)
    expect(o.revenue.previous).toBe(30)
    expect(o.revenue.changePct).toBe(100)
    expect(o.topProducts[0]).toMatchObject({ name: 'Bag', units: 2, revenue: 60 })
    expect(o.orders.toFulfil).toBe(2)
  })

  it('suggests from real facts, urgent first', () => {
    const overview = buildOverview([order('2026-12-10T09:00:00Z', 60)], input)
    const suggestions = buildSuggestions({
      storeName: 'Adwoa', published: true, hasDeliveryRules: false, fulfillmentMode: 'delivery', payoutReady: false, ledgerBalance: 60,
      productCount: 5, productsWithoutPhoto: 5, lowStock: [], invoicesDue: 0, invoicesDueAmount: 0, paidOrdersAllTime: 1,
      oldestUnfulfilledHours: 60, unfulfilledCount: 1, overview,
    })
    expect(suggestions.length).toBeLessThanOrEqual(5)
    expect(suggestions[0].id).toBe('late-orders')
    expect(suggestions.map((s) => s.id)).toEqual(expect.arrayContaining(['delivery', 'payout']))
  })

  it('always gives at least three suggestions', () => {
    const overview = buildOverview([], input)
    const base = { storeName: 'A', published: true, storeUrl: 'https://a.seltra.co', hasDeliveryRules: true, fulfillmentMode: 'delivery', payoutReady: true, ledgerBalance: 0, productCount: 20, productsWithoutPhoto: 0, lowStock: [], invoicesDue: 0, invoicesDueAmount: 0, paidOrdersAllTime: 5, oldestUnfulfilledHours: null, unfulfilledCount: 0, overview }
    expect(buildSuggestions(base).length).toBeGreaterThanOrEqual(3)
    expect(new Set(buildSuggestions(base).map((s) => s.id)).size).toBe(buildSuggestions(base).length)
  })
})
