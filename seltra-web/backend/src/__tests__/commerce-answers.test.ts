import { answerCommerce, commerceSnapshot, detectCommerceIntent, type CommerceLoader, type OrderRow, type ProductRow } from '../agent/commerce-answers'

const NOW = new Date('2026-12-18T15:00:00Z')
const product = (name: string, price: number, extra: Partial<ProductRow> = {}): ProductRow => ({ name, price, currency: 'GHS', quantity: null, trackInventory: false, status: 'active', ...extra })
const order = (email: string, total: number, extra: Partial<OrderRow> = {}): OrderRow => ({
  createdAt: new Date('2026-12-18T09:00:00Z'), totalAmount: total, merchantAmount: total * 0.98, currency: 'GHS', status: 'paid',
  customerEmail: email, customerName: null, items: [{ productName: 'Accra Tote', quantity: 1, price: total }], ...extra,
})

function loader(data: { products?: ProductRow[]; orders?: OrderRow[]; customers?: Array<{ email: string; name: string | null; createdAt: Date }>; stores?: string[] }): CommerceLoader & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    storeNames: data.stores ?? ['Leather Co'],
    products: async () => { calls.push('products'); return data.products ?? [] },
    orders: async (since) => { calls.push('orders'); return (data.orders ?? []).filter((o) => !since || o.createdAt >= since) },
    customers: async () => { calls.push('customers'); return data.customers ?? [] },
  }
}
const ask = async (text: string, data: Parameters<typeof loader>[0]) => {
  const intent = detectCommerceIntent(text)
  return intent ? answerCommerce(intent, loader(data), NOW) : null
}

describe('commerce questions are recognised', () => {
  it.each([
    ['What are my product range prices', 'prices'],
    ['how much do my products cost?', 'prices'],
    ['how many products do I have', 'product_count'],
    ['show my products', 'list_products'],
    ['what is running low on stock?', 'low_stock'],
    ['what are my best sellers', 'top_products'],
    ['how many orders today', 'order_count'],
    ['show my latest orders', 'recent_orders'],
    ['which orders are waiting to be shipped', 'to_fulfil'],
    ['how much did I make this week', 'sales'],
    ['what are my sales today?', 'sales'],
    ['check who buys from me', 'top_customers'],
    ['who are my best customers', 'top_customers'],
    ['how many customers do I have', 'customer_count'],
  ])('%s -> %s', (text, kind) => {
    expect(detectCommerceIntent(text)?.kind).toBe(kind)
  })

  it('never treats an action or a build request as a question', () => {
    for (const text of [
      'send an invoice for 3 bags to john@gmail.com',
      'message all my customers about black friday',
      'email my customers a discount',
      'change the price of my products to 50',
      'add a product',
      'delete my orders',
      'write a description for my products',
      'build me a store with product prices',
      'refund the last order',
    ]) expect(detectCommerceIntent(text)).toBeNull()
  })

  it('leaves general and unrelated questions to the assistant', () => {
    for (const text of ['Who is my ideal customer', 'how do I get more customers', 'what is a good price for leather bags', 'hello', 'what is SEO']) {
      expect(detectCommerceIntent(text)).toBeNull()
    }
  })

  it('a question about two different things goes to the assistant, which is given the real figures', () => {
    expect(detectCommerceIntent('which of my products is the most expensive and how much stock is left')).toBeNull()
    expect(detectCommerceIntent('how many orders and how much did I make')).toBeNull()
    // ...but one topic with "and" in it is still a fixed lookup.
    expect(detectCommerceIntent('show my products and prices')?.kind).toBeDefined()
  })

  it('ignores long or multi-line messages', () => {
    expect(detectCommerceIntent('how many orders today\nand also write me a story')).toBeNull()
    expect(detectCommerceIntent(`what are my sales ${'x'.repeat(300)}`)).toBeNull()
  })
})

describe('answers come from the merchant data', () => {
  it('gives the price range with the cheapest and dearest product', async () => {
    const reply = await ask('what are my product prices', { products: [product('Tote', 450), product('Wallet', 120), product('Weekender', 900)] })
    expect(reply).toContain('3 products from GHS 120 (Wallet) to GHS 900 (Weekender)')
    expect(reply).toContain('about GHS 490 on average')
  })

  it('keeps currencies apart and skips archived products', async () => {
    const reply = await ask('what are my product prices', { products: [product('A', 10), product('B', 5, { currency: 'USD' }), product('Old', 999, { status: 'archived' })] })
    expect(reply).toContain('A is GHS 10')
    expect(reply).toContain('B is USD 5')
    expect(reply).not.toContain('Old')
  })

  it('says so plainly when there is nothing yet, and invents nothing', async () => {
    expect(await ask('what are my product prices', { products: [] })).toContain('no products')
    expect(await ask('how many orders today', { orders: [] })).toBe('No orders today in Leather Co.')
    expect(await ask('what are my best sellers', { orders: [] })).toContain('No paid orders yet')
    expect(await ask('how many products do I have', { stores: [] })).toContain('don’t have a store yet')
  })

  it('totals paid sales for today only, net of the fee', async () => {
    const reply = await ask('how much did I make today', { orders: [order('a@x.com', 100), order('b@x.com', 200), order('c@x.com', 500, { createdAt: new Date('2026-12-10T09:00:00Z') }), order('d@x.com', 50, { merchantAmount: null, status: 'pending' })] })
    expect(reply).toContain('2 paid orders today')
    expect(reply).toContain('GHS 294')
  })

  it('counts paid and unpaid orders', async () => {
    const reply = await ask('how many orders today', { orders: [order('a@x.com', 100), order('b@x.com', 50, { merchantAmount: null, status: 'pending' })] })
    expect(reply).toBe('2 orders today in Leather Co: 1 paid, 1 waiting for payment.')
  })

  it('ranks customers by number of orders', async () => {
    const reply = await ask('who buys from me', { orders: [order('ama@x.com', 100, { customerName: 'Ama' }), order('ama@x.com', 80, { customerName: 'Ama' }), order('kofi@x.com', 300, { customerName: 'Kofi' })] })
    expect(reply).toContain('Ama (2 orders, GHS 180)')
    expect(reply).toContain('Kofi (1 order, GHS 300)')
    expect(reply).toContain('2 customers have bought so far, 1 of them more than once')
  })

  it('lists out-of-stock and low-stock products', async () => {
    const reply = await ask('what is running low on stock', { products: [product('Tote', 10, { trackInventory: true, quantity: 0 }), product('Wallet', 10, { trackInventory: true, quantity: 3 }), product('Belt', 10, { trackInventory: true, quantity: 40 })] })
    expect(reply).toContain('Out of stock: Tote')
    expect(reply).toContain('Wallet (3 left)')
    expect(reply).not.toContain('Belt')
  })

  it('names the stores when the merchant has several', async () => {
    const reply = await ask('how many products do I have', { stores: ['A', 'B'], products: [product('x', 1)] })
    expect(reply).toContain('across your 2 stores')
  })

  it('reads only what the question needs', async () => {
    const data = loader({ products: [product('x', 1)] })
    await answerCommerce(detectCommerceIntent('what are my product prices')!, data, NOW)
    expect(data.calls).toEqual(['products'])
  })
})

describe('billing, invoices, wallet, buying days, store status (from real conversations)', () => {
  it.each([
    ['whats mu current billing and token usage', 'billing'],
    ['how many credits do I have left', 'billing'],
    ['which days do they normally buy from me', 'buying_days'],
    ['when do my customers buy?', 'buying_days'],
    ['what is my busiest day', 'buying_days'],
    ['how many invoices have I sent', 'invoices'],
    ['which invoices are unpaid', 'invoices'],
    ['how much can I withdraw', 'wallet'],
    ['what is my store link', 'store_status'],
    ['is my store live?', 'store_status'],
    ['who are my customers now', 'top_customers'],
  ])('%s -> %s', (text, kind) => expect(detectCommerceIntent(text)?.kind).toBe(kind))

  it('billing never claims token counts, and shows plan, credits, reset and store limit', async () => {
    const data = loader({})
    data.account = async () => ({ plan: 'free', maxStores: 1, storeCount: 1, credits: { used: 2.3, limit: 5, left: 2.7, period: 'day', resetsAt: '2026-12-19T00:00:00.000Z', monthlyCap: 30, monthlyRemaining: 10 } })
    const reply = await answerCommerce(detectCommerceIntent('whats my current billing and token usage')!, data, NOW)
    expect(reply).toContain('Free plan')
    expect(reply).toContain('2.3 used of 5 today, 2.7 left')
    expect(reply).toContain('00:00 UTC')
    data.account = async () => ({ plan: 'premium', maxStores: 3, storeCount: 2, credits: { used: 23, limit: 100, left: 77, period: 'month', resetsAt: '2027-01-01T00:00:00.000Z' } })
    const monthly = await answerCommerce(detectCommerceIntent('whats my billing')!, data, NOW)
    expect(monthly).toContain('They reset on 1 January')
    expect(monthly).not.toContain('00:00 UTC')
    data.account = async () => ({ plan: 'free', maxStores: 1, storeCount: 1, credits: { used: 2.3, limit: 5, left: 2.7, period: 'day', resetsAt: '2026-12-19T00:00:00.000Z', monthlyCap: 30, monthlyRemaining: 10 } })
    expect(reply).toContain('1 of 1')
    expect(reply).toContain('credits, not tokens')
  })

  it('finds the busiest days and warns when the sample is small', async () => {
    const mon = (h: number) => new Date(`2026-12-14T${String(h).padStart(2, '0')}:00:00Z`)
    const reply = await ask('which days do they normally buy from me', { orders: [order('a@x.com', 10, { createdAt: mon(14) }), order('b@x.com', 10, { createdAt: mon(14) }), order('c@x.com', 10, { createdAt: new Date('2026-12-17T10:00:00Z') })] })
    expect(reply).toContain('Mondays (2 orders)')
    expect(reply).toContain('Thursdays (1 order)')
    expect(reply).toContain('2pm')
    expect(reply).toContain('only 3 paid orders')
  })

  it('summarises invoices: what is owed and what is overdue', async () => {
    const data = loader({})
    data.invoices = async () => [
      { number: 'INV-1', total: 930, currency: 'GHS', status: 'sent', dueDate: new Date('2026-12-01'), customerName: 'Ama', createdAt: new Date('2026-11-20') },
      { number: 'INV-2', total: 100, currency: 'GHS', status: 'paid', dueDate: null, customerName: 'Kofi', createdAt: new Date('2026-11-21') },
    ]
    const reply = await answerCommerce(detectCommerceIntent('which invoices are unpaid')!, data, NOW)
    expect(reply).toContain('2 invoices')
    expect(reply).toContain('GHS 930')
    expect(reply).toContain('1 overdue')
  })

  it('wallet and store link', async () => {
    const data = loader({})
    data.wallet = async () => [{ balance: 441, currency: 'GHS' }]
    data.storeInfo = [{ name: 'Leather Co', url: 'https://leather.seltra.co', live: true }]
    expect(await answerCommerce(detectCommerceIntent('how much can I withdraw')!, data, NOW)).toContain('GHS 441')
    expect(await answerCommerce(detectCommerceIntent('what is my store link')!, data, NOW)).toContain('live at https://leather.seltra.co')
  })

  it('returns null, so the assistant answers, when a source is not available', async () => {
    expect(await answerCommerce(detectCommerceIntent('whats my billing')!, loader({}), NOW)).toBeNull()
  })

  it('the snapshot for the model carries real product, order and customer figures', async () => {
    const data = loader({ products: [product('Tote', 450, { trackInventory: true, quantity: 3 })], orders: [order('a@x.com', 100, { customerName: 'Ama' })], customers: [{ email: 'a@x.com', name: 'Ama', createdAt: NOW }] })
    const text = await commerceSnapshot(data, NOW)
    expect(text).toContain('Tote - GHS 450, 3 in stock')
    expect(text).toContain('1 in total, 1 paid')
    expect(text).toContain('Customers: 1')
    expect(text).toContain('Ama')
  })
})
