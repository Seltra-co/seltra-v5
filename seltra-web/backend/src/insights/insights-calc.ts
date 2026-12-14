// The numbers behind a merchant's Dashboard, Sales and Analytics pages, and the suggestions the agent makes. Pure
// functions over plain rows so the arithmetic is tested on its own. One source of truth: every page asks the server
// for these figures instead of adding up whatever slice of orders it happened to load.
//
// "Paid" means the order was credited (it has a merchantAmount). Revenue is what the merchant receives after
// Seltra's fee; gross is what customers paid. Days are UTC days, which are Ghana's days.

export type OrderRow = {
  createdAt: Date
  totalAmount: number
  merchantAmount: number | null
  seltraFee: number | null
  status: string
  items: Array<{ productId?: string; productName?: string; quantity?: number; price?: number | string }>
}

export type Range = '7d' | '30d' | '90d' | '6m' | '12m' | 'all'
export const RANGES: Range[] = ['7d', '30d', '90d', '6m', '12m', 'all']

const DAY = 86_400_000
export const startOfDay = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
const isoDay = (date: Date) => date.toISOString().slice(0, 10)
const money = (value: number) => Math.round(value * 100) / 100

/** Percent change from `before` to `now`; null when there is nothing to compare with (never a fake 0%). */
export function pctChange(now: number, before: number): number | null {
  if (!Number.isFinite(now) || !Number.isFinite(before)) return null
  if (before === 0) return now === 0 ? 0 : null
  return Math.round(((now - before) / before) * 1000) / 10
}

export function rangeBounds(range: Range, now: Date) {
  const today = startOfDay(now)
  const end = new Date(today.getTime() + DAY) // exclusive: the end of today
  if (range === 'all') return { start: new Date(0), end, previousStart: null as Date | null, days: null as number | null }
  const days = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : range === '6m' ? 183 : 365
  const start = new Date(end.getTime() - days * DAY)
  return { start, end, previousStart: new Date(start.getTime() - days * DAY), days }
}

/** A paid order the merchant has not shipped yet (a paid order starts as 'paid'; older ones may say pending/processing). */
export const needsFulfilment = (row: { status: string }) => ['paid', 'pending', 'processing'].includes(row.status)

const sum = (rows: OrderRow[], pick: (row: OrderRow) => number) => rows.reduce((total, row) => total + pick(row), 0)
const net = (row: OrderRow) => row.merchantAmount ?? row.totalAmount

export type Overview = ReturnType<typeof buildOverview>

export function buildOverview(paid: OrderRow[], input: { range: Range; now: Date; customers: Array<{ createdAt: Date; marketingOptIn: boolean }>; awaitingPayment: number; invoicesDue?: number }) {
  const { range, now } = input
  const { start, end, previousStart, days } = rangeBounds(range, now)
  const today = startOfDay(now)
  const yesterday = new Date(today.getTime() - DAY)
  const within = (row: OrderRow, from: Date, to: Date) => row.createdAt >= from && row.createdAt < to
  const inRange = paid.filter((row) => within(row, start, end))
  const before = previousStart ? paid.filter((row) => within(row, previousStart, start)) : []
  const todayRows = paid.filter((row) => within(row, today, end))
  const yesterdayRows = paid.filter((row) => within(row, yesterday, today))

  const revenueToday = money(sum(todayRows, net))
  const revenueYesterday = money(sum(yesterdayRows, net))
  const revenue = money(sum(inRange, net))
  const previousRevenue = money(sum(before, net))

  // A daily series for up to 90 days, monthly for a year or all time.
  const monthly = range === '12m' || range === '6m' || range === 'all'
  const buckets = new Map<string, { revenue: number; orders: number }>()
  const first = range === 'all' ? (paid.reduce<Date | null>((min, row) => (!min || row.createdAt < min ? row.createdAt : min), null) ?? today) : start
  if (monthly) {
    const cursor = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1))
    const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    while (cursor <= last) { buckets.set(cursor.toISOString().slice(0, 7), { revenue: 0, orders: 0 }); cursor.setUTCMonth(cursor.getUTCMonth() + 1) }
  } else {
    for (let day = new Date(start); day < end; day = new Date(day.getTime() + DAY)) buckets.set(isoDay(day), { revenue: 0, orders: 0 })
  }
  for (const row of inRange) {
    const key = monthly ? row.createdAt.toISOString().slice(0, 7) : isoDay(startOfDay(row.createdAt))
    const bucket = buckets.get(key)
    if (bucket) { bucket.revenue += net(row); bucket.orders += 1 }
  }
  const series = [...buckets.entries()].map(([date, value]) => ({ date, revenue: money(value.revenue), orders: value.orders }))

  const products = new Map<string, { name: string; units: number; revenue: number }>()
  for (const row of inRange) {
    for (const item of row.items) {
      const name = item.productName?.trim() || 'Product'
      const key = item.productId || name
      const quantity = Number(item.quantity ?? 1) || 1
      const entry = products.get(key) ?? { name, units: 0, revenue: 0 }
      entry.units += quantity
      entry.revenue += (Number(item.price ?? 0) || 0) * quantity
      products.set(key, entry)
    }
  }
  const topProducts = [...products.values()].sort((a, b) => b.revenue - a.revenue || b.units - a.units).slice(0, 5).map((p) => ({ ...p, revenue: money(p.revenue) }))

  const customersNew = input.customers.filter((c) => c.createdAt >= start && c.createdAt < end).length
  const customersBefore = previousStart ? input.customers.filter((c) => c.createdAt >= previousStart && c.createdAt < start).length : 0
  const byStatus: Record<string, number> = {}
  for (const row of paid) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1

  return {
    range,
    days,
    revenue: {
      today: revenueToday, yesterday: revenueYesterday, todayChangePct: pctChange(revenueToday, revenueYesterday),
      period: revenue, previous: previousRevenue, changePct: previousStart ? pctChange(revenue, previousRevenue) : null,
      gross: money(sum(inRange, (row) => row.totalAmount)), seltraFees: money(sum(inRange, (row) => row.seltraFee ?? 0)),
      allTime: money(sum(paid, net)),
    },
    orders: {
      paid: inRange.length, previous: before.length, changePct: previousStart ? pctChange(inRange.length, before.length) : null,
      today: todayRows.length, yesterday: yesterdayRows.length, todayChangePct: pctChange(todayRows.length, yesterdayRows.length),
      averageValue: inRange.length ? money(revenue / inRange.length) : 0,
      toFulfil: paid.filter(needsFulfilment).length,
      awaitingPayment: input.awaitingPayment,
      invoicesDue: input.invoicesDue ?? 0,
      byStatus,
    },
    customers: {
      total: input.customers.length,
      newInPeriod: customersNew,
      changePct: previousStart ? pctChange(customersNew, customersBefore) : null,
      marketingOptIn: input.customers.filter((c) => c.marketingOptIn).length,
    },
    series,
    seriesUnit: monthly ? 'month' : 'day',
    topProducts,
  }
}

// ── Suggestions ────────────────────────────────────────────────────────────────

export type Suggestion = { id: string; title: string; detail: string; tone: 'good' | 'attention' | 'info'; action?: { label: string; tab: string; url?: string } }

export type SuggestionFacts = {
  storeName: string
  published: boolean
  storeUrl?: string | null
  hasDeliveryRules: boolean
  fulfillmentMode: string | null
  payoutReady: boolean
  ledgerBalance: number
  productCount: number
  productsWithoutPhoto: number
  lowStock: Array<{ name: string; quantity: number }>
  invoicesDue: number
  invoicesDueAmount: number
  paidOrdersAllTime: number
  oldestUnfulfilledHours: number | null
  unfulfilledCount: number
  overview: Overview
  quietProduct?: string | null
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
const cedis = (value: number) => `GH₵ ${value.toLocaleString('en-GH', { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 })}`

/** What the merchant should look at next, in priority order, from their own store data. At most five. */
export function buildSuggestions(facts: SuggestionFacts): Suggestion[] {
  const out: Array<Suggestion & { weight: number }> = []
  const add = (weight: number, suggestion: Suggestion) => out.push({ ...suggestion, weight })
  const { overview } = facts

  if (!facts.published) add(100, { id: 'publish', tone: 'attention', title: 'Publish your store', detail: `${facts.storeName} is not live yet, so customers cannot see or buy from it.`, action: { label: 'Open Store', tab: 'store' } })
  if (facts.unfulfilledCount && (facts.oldestUnfulfilledHours ?? 0) >= 24) add(95, { id: 'late-orders', tone: 'attention', title: `${plural(facts.unfulfilledCount, 'paid order')} waiting to ship`, detail: `The oldest was paid about ${Math.round((facts.oldestUnfulfilledHours ?? 0) / 24)} day(s) ago. Customers who paid expect an update.`, action: { label: 'Open Orders', tab: 'orders' } })
  else if (facts.unfulfilledCount) add(70, { id: 'new-orders', tone: 'info', title: `${plural(facts.unfulfilledCount, 'order')} to fulfil`, detail: 'Move them to Processing or Shipped so customers hear from you.', action: { label: 'Open Orders', tab: 'orders' } })
  if (facts.published && facts.fulfillmentMode !== 'pickup' && facts.productCount > 0 && !facts.hasDeliveryRules) add(90, { id: 'delivery', tone: 'attention', title: 'Set your delivery fee', detail: 'Your store has no delivery pricing saved, so customers are charged for products only.', action: { label: 'Set delivery fee', tab: 'delivery' } })
  if (facts.ledgerBalance > 0 && !facts.payoutReady) add(88, { id: 'payout', tone: 'attention', title: `Add where to send your ${cedis(facts.ledgerBalance)}`, detail: 'You have earnings waiting. Add a Mobile Money or bank account to withdraw them.', action: { label: 'Open Payments', tab: 'payments' } })
  else if (facts.ledgerBalance > 0) add(60, { id: 'withdraw', tone: 'good', title: `${cedis(facts.ledgerBalance)} is ready to withdraw`, detail: 'Your earnings are in your Seltra balance.', action: { label: 'Open Payments', tab: 'payments' } })
  const out0 = facts.lowStock.filter((p) => p.quantity <= 0)
  const low = facts.lowStock.filter((p) => p.quantity > 0)
  if (out0.length) add(85, { id: 'out-of-stock', tone: 'attention', title: `${out0[0].name}${out0.length > 1 ? ` and ${out0.length - 1} more are` : ' is'} out of stock`, detail: 'Customers cannot buy it until you restock or mark it unavailable.', action: { label: 'Open Products', tab: 'products' } })
  else if (low.length) add(65, { id: 'low-stock', tone: 'attention', title: `${low[0].name} is running low`, detail: `Only ${low[0].quantity} left${low.length > 1 ? `, and ${low.length - 1} other ${low.length === 2 ? 'product is' : 'products are'} low too` : ''}.`, action: { label: 'Open Products', tab: 'products' } })
  if (facts.productsWithoutPhoto) add(55, { id: 'photos', tone: 'info', title: `${plural(facts.productsWithoutPhoto, 'product')} without a photo`, detail: 'Products with photos sell far better. Add one for each.', action: { label: 'Open Products', tab: 'products' } })
  if (facts.invoicesDue) add(62, { id: 'invoices', tone: 'info', title: `${plural(facts.invoicesDue, 'invoice')} still open`, detail: `${cedis(facts.invoicesDueAmount)} is waiting to be paid.`, action: { label: 'Open Invoices', tab: 'invoices' } })

  if (facts.published && facts.paidOrdersAllTime === 0) add(75, { id: 'first-sale', tone: 'info', title: 'Share your store to get your first sale', detail: facts.storeUrl ? `Send ${facts.storeUrl.replace(/^https?:\/\//, '')} to friends, WhatsApp groups and your social pages.` : 'Send your store link to friends, WhatsApp groups and your social pages.', action: facts.storeUrl ? { label: 'Share link', tab: 'share', url: facts.storeUrl } : { label: 'Open Store', tab: 'store' } })
  const change = overview.revenue.changePct
  if (change !== null && overview.orders.previous > 0) {
    if (change <= -20) add(72, { id: 'sales-down', tone: 'attention', title: `Sales are down ${Math.abs(Math.round(change))}%`, detail: `${cedis(overview.revenue.period)} compared with ${cedis(overview.revenue.previous)} in the period before. A discount or a message to past customers can help.`, action: { label: 'Open Marketing', tab: 'marketing' } })
    else if (change >= 20) add(58, { id: 'sales-up', tone: 'good', title: `Sales are up ${Math.round(change)}%`, detail: `${cedis(overview.revenue.period)} this period. Keep the momentum with a thank-you message to new customers.`, action: { label: 'Open Marketing', tab: 'marketing' } })
  }
  const top = overview.topProducts[0]
  if (top && overview.orders.paid >= 3) add(50, { id: 'top-product', tone: 'good', title: `${top.name} is your best seller`, detail: `${plural(top.units, 'unit')} sold for ${cedis(top.revenue)} this period. Make sure it is always in stock.`, action: { label: 'Open Products', tab: 'products' } })
  if (facts.quietProduct) add(45, { id: 'quiet-product', tone: 'info', title: `${facts.quietProduct} has not sold lately`, detail: 'Try a discount, a clearer photo or a spot on your home page.', action: { label: 'Open Products', tab: 'products' } })
  if (overview.customers.marketingOptIn >= 3) add(48, { id: 'opt-in', tone: 'info', title: `${overview.customers.marketingOptIn} customers want to hear from you`, detail: 'They agreed to marketing messages. Tell them about a new product or offer.', action: { label: 'Open Marketing', tab: 'marketing' } })

  // Never fewer than three: when the store has few urgent signals, add steady-state advice drawn from its own numbers.
  if (out.length < 3) {
    const have = new Set(out.map((s) => s.id))
    const filler: Array<Suggestion & { weight: number }> = []
    if (facts.published) filler.push({ id: 'share', weight: 20, tone: 'info', title: 'Share your store link', detail: facts.storeUrl ? `${facts.storeUrl.replace(/^https?:\/\//, '')} - post it on WhatsApp status, Instagram and your socials.` : 'Post your store link on WhatsApp status, Instagram and your socials.', action: facts.storeUrl ? { label: 'Share link', tab: 'share', url: facts.storeUrl } : { label: 'Open Store', tab: 'store' } })
    if (facts.productCount < 12) filler.push({ id: 'grow-catalog', weight: 19, tone: 'info', title: `Add more products (you have ${facts.productCount})`, detail: 'Stores with a wider range get more repeat buyers. Add your next best sellers.', action: { label: 'Open Products', tab: 'products' } })
    if (overview.customers.total > 0) filler.push({ id: 'follow-up', weight: 18, tone: 'info', title: `Follow up with your ${plural(overview.customers.total, 'customer')}`, detail: 'A short thank-you or a new-arrival message brings people back.', action: { label: 'Open Marketing', tab: 'marketing' } })
    filler.push({ id: 'review-analytics', weight: 17, tone: 'info', title: 'Check your analytics', detail: overview.orders.paid ? `${plural(overview.orders.paid, 'paid order')} this period, average ${cedis(overview.orders.averageValue)}. See what is driving sales.` : 'See visits and sales here as soon as customers start arriving.', action: { label: 'Open Analytics', tab: 'analytics' } })
    filler.push({ id: 'review-orders', weight: 16, tone: 'info', title: 'Review your latest orders', detail: 'Keep statuses up to date so customers always know where their order is.', action: { label: 'Open Orders', tab: 'orders' } })
    for (const item of filler) { if (out.length >= 3) break; if (!have.has(item.id)) out.push(item) }
  }
  return out.sort((a, b) => b.weight - a.weight).slice(0, 5).map(({ weight: _weight, ...suggestion }) => suggestion)
}
