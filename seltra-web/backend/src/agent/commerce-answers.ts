/**
 * Plain questions about the merchant's own business, answered straight from their data: no model call, no credits,
 * no sandbox. "What are my product prices", "how many orders today", "who buys the most from me".
 *
 * Rules that keep this safe:
 *  - read only: nothing here changes anything, and nothing here sends anything;
 *  - scoped: every query is limited to the stores the signed-in merchant owns;
 *  - a message that asks for a change ("add", "send", "delete", "change the price") is never handled here;
 *  - no match returns null, and the normal assistant answers instead.
 */

export type CommerceKind =
  | 'prices' | 'product_count' | 'list_products' | 'low_stock' | 'top_products'
  | 'order_count' | 'recent_orders' | 'to_fulfil'
  | 'sales'
  | 'customer_count' | 'top_customers'
  | 'buying_days' | 'billing' | 'invoices' | 'wallet' | 'store_status'

export type SalesWindow = 'today' | 'yesterday' | 'week' | 'month' | 'all'
export type CommerceIntent = { kind: CommerceKind; window: SalesWindow }

export type ProductRow = { name: string; price: number; currency: string; quantity: number | null; trackInventory: boolean; status: string }
export type OrderRow = { createdAt: Date; totalAmount: number; merchantAmount: number | null; currency: string; status: string; customerEmail: string; customerName: string | null; items: unknown }
export type CustomerRow = { email: string; name: string | null; createdAt: Date }
export type InvoiceRow = { number: string; total: number; currency: string; status: string; dueDate: Date | null; customerName: string; createdAt: Date }
export type AccountInfo = {
  plan: string
  maxStores: number
  storeCount: number
  credits: { used: number; limit: number; left: number; period: 'day' | 'month'; resetsAt: string; monthlyCap?: number; monthlyRemaining?: number } | null
}

/** What the answers need from the database. Each is read only when the question needs it. */
export type CommerceLoader = {
  storeNames: string[]
  products: () => Promise<ProductRow[]>
  orders: (since?: Date) => Promise<OrderRow[]>
  customers: () => Promise<CustomerRow[]>
  /** The rest are optional so a caller that cannot supply one still gets every other answer. */
  invoices?: () => Promise<InvoiceRow[]>
  account?: () => Promise<AccountInfo>
  wallet?: () => Promise<Array<{ balance: number; currency: string }>>
  storeInfo?: Array<{ name: string; url: string | null; live: boolean }>
}

const DAY = 86_400_000
const LOW_STOCK_AT = 5

function normalise(text: string) {
  return text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Words that mean "change something" or "send something": those are actions, never answered here. */
const ACTION_WORDS = /\b(add|create|make|build|change|update|edit|set|rename|delete|remove|send|email|sms|text|message|refund|publish|write|generate|draft|improve|reduce|increase|raise|lower|discount|promote|advertise|post)\b/
const ACTION_START = /^(please )?(invoice|bill|charge)\b/
const ASKING = /^(how|what|whats|which|who|whos|when|show|list|check|see|view|display|give|tell|find|do i|did i|have i|are there|is there|any)\b/

function windowOf(said: string): SalesWindow {
  if (/\btoday\b|\bso far today\b/.test(said)) return 'today'
  if (/\byesterday\b/.test(said)) return 'yesterday'
  if (/\b(this|last|past) week\b|\b7 days\b/.test(said)) return 'week'
  if (/\b(this|last|past) month\b|\b30 days\b/.test(said)) return 'month'
  return 'all'
}

/** Which question this is, or null when it is not a plain question about the merchant's own business. */
export function detectCommerceIntent(text: string): CommerceIntent | null {
  const raw = text.trim()
  if (!raw || raw.length > 200 || raw.includes('\n')) return null
  // "how much did I make" is a question about money in, not a request to make something.
  const said = normalise(raw).replace(/\bhow much (did|do|have|has|will|can) (i|we) (make|made)\b/, 'how much $1 $2 earn')
  if (!said) return null
  // "send an invoice", "message all my customers", "change the price": an action, handled elsewhere.
  if (ACTION_WORDS.test(said) || ACTION_START.test(said)) return null
  if (!ASKING.test(said) && !raw.endsWith('?')) return null
  const window = windowOf(said)
  const has = (pattern: RegExp) => pattern.test(said)
  // One question about two different things ("the dearest product and how much stock is left") is more than one
  // lookup. The assistant answers it, with the merchant's real figures in front of it.
  const topics = [/\b(prices?|cost|costs|expensive|cheapest|cheap|dearest)\b/, /\b(stock|inventory|left in)\b/, /\b(customers?|buyers?|clients?)\b/, /\b(spent|spend|revenue|sales|income|earn|earned|made)\b/, /\borders?\b/, /\binvoices?\b/, /\b(plan|credits?|billing)\b/]
  if (/\b(and|also|plus|as well as)\b/.test(said) && topics.filter((topic) => topic.test(said)).length >= 2) return null
  const intent = (kind: CommerceKind): CommerceIntent => ({ kind, window })

  const product = /\b(products?|items?|catalog(ue)?|inventory|stock|goods)\b/
  const orders = /\b(orders?|purchases?|sales orders?)\b/
  const customers = /\b(customers?|buyers?|clients?|shoppers?)\b/

  // Billing and usage: "my billing and token usage", "how many credits", "what plan". Checked first so "usage" never reads as sales.
  if (has(/\b(billing|subscription|credits?|tokens?|usage|ai usage|plan limits?|my plan|what plan|which plan)\b/)) return intent('billing')
  if (has(/\b(payout|payouts|withdraw|withdrawal|cash ?out|wallet|available balance|my balance|how much (can|do) i (withdraw|have))\b/)) return intent('wallet')
  if (has(/\binvoices?\b/)) return intent('invoices')
  if (has(/\b(which|what|when)\b.*\b(days?|day of the week|weekdays?|times?|hours?)\b.*\b(buy|bought|order|purchase|shop|busy|busiest|sales?)\b/) || has(/\bwhen do (they|customers|people|my customers)\b.*\b(buy|order|purchase|shop)\b/) || has(/\b(busiest|best|peak|quietest|slowest)\b.*\b(day|days|time|hour|hours)\b/)) return intent('buying_days')
  if (has(/\b(store|shop|site|website)\b.*\b(link|url|address|live|online|published|domain)\b/) || has(/\b(link|url|address|domain)\b.*\b(store|shop|site|website)\b/) || has(/\bis my (store|shop|site|website) (live|online|published|up)\b/)) return intent('store_status')

  // Customers: "who buys from me" / "who are my best customers" / "how many customers".
  if (has(/\bwho (buys|bought|orders|ordered|purchases|purchased|shops)\b/) || has(/\b(best|top|biggest|loyal|repeat|regular|frequent)\b.*\bcustomers?\b/) || has(/\bwho are my (customers|buyers)\b/)) return intent('top_customers')
  if (has(customers) && has(/\b(how many|number of|count|total)\b/)) return intent('customer_count')

  // Money in: "how much did I make", "my sales", "revenue this month".
  if (has(/\b(sales|revenue|earnings?|income|turnover|takings)\b/) || has(/\bhow much\b.*\b(made|make|earned|earn|sold|sell|received|got)\b/) || has(/\bhow (am i|are we) doing\b/)) return intent('sales')

  // Orders.
  if (has(/\b(waiting|need|needs|ready|to be|yet to be|not yet)\b.*\b(shipped|fulfilled|fulfilment|delivered|dispatched|packed)\b/) || has(/\b(pending|unfulfilled|unshipped|open)\b.*\borders?\b/)) return intent('to_fulfil')
  if (has(orders) && has(/\b(how many|number of|count|total)\b/)) return intent('order_count')
  if (has(orders) && has(/\b(recent|latest|last|newest|new)\b/)) return intent('recent_orders')
  if (has(/\b(show|list|see|view|check)\b/) && has(orders)) return intent('recent_orders')

  // Products.
  if (has(/\b(low|running low|running out|out of|almost out|left in)\b.*\b(stock|inventory)\b/) || has(/\bwhat.*\b(running out|sold out|out of stock)\b/) || has(/\b(low|out of) stock\b/)) return intent('low_stock')
  if (has(/\b(best sell(ing|ers?)|top sell(ing|ers?)|most popular|sells? (the )?most|sell best|popular)\b/)) return intent('top_products')
  if (has(/\b(prices?|pricing|cost|costs|priced|how much)\b/) && (has(product) || has(/\brange\b/))) return intent('prices')
  if (has(product) && has(/\b(how many|number of|count|total)\b/)) return intent('product_count')
  if (has(/\b(show|list|see|view|check|what|which)\b/) && has(product) && has(/\b(my|our|i have|do i)\b/)) return intent('list_products')
  return null
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`
}

const money = (value: number, currency: string) => `${currency} ${value.toLocaleString('en-GH', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`

/** Money grouped by currency, so a store selling in two currencies is never added into one meaningless number. */
function moneyByCurrency(rows: Array<{ amount: number; currency: string }>) {
  const totals = new Map<string, number>()
  for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + row.amount)
  return [...totals.entries()].map(([currency, amount]) => money(Math.round(amount * 100) / 100, currency)).join(' and ') || '0'
}

const startOfDay = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))

function windowBounds(window: SalesWindow, now: Date): { from: Date | undefined; to: Date | undefined; label: string } {
  const today = startOfDay(now)
  switch (window) {
    case 'today': return { from: today, to: undefined, label: 'today' }
    case 'yesterday': return { from: new Date(today.getTime() - DAY), to: today, label: 'yesterday' }
    case 'week': return { from: new Date(today.getTime() - 6 * DAY), to: undefined, label: 'in the last 7 days' }
    case 'month': return { from: new Date(today.getTime() - 29 * DAY), to: undefined, label: 'in the last 30 days' }
    default: return { from: undefined, to: undefined, label: 'so far' }
  }
}

type Item = { productId?: string; productName?: string; quantity?: number; price?: number | string }
const itemsOf = (value: unknown): Item[] => (Array.isArray(value) ? (value as Item[]) : [])
const isPaid = (row: OrderRow) => row.merchantAmount !== null
const scopeNote = (names: string[]) => (names.length > 1 ? ` across your ${names.length} stores` : names.length === 1 ? ` in ${names[0]}` : '')

export async function answerCommerce(intent: CommerceIntent, loader: CommerceLoader, now = new Date()): Promise<string | null> {
  const where = scopeNote(loader.storeNames)
  if (!loader.storeNames.length) return 'You don’t have a store yet, so there’s nothing to look up. Switch to Build and tell me about your business to make your first one.'

  switch (intent.kind) {
    case 'prices': {
      const products = (await loader.products()).filter((p) => p.status !== 'archived')
      if (!products.length) return `You have no products${where} yet. Add some from the Products page, or ask me in Build to create them.`
      const byCurrency = new Map<string, ProductRow[]>()
      for (const product of products) byCurrency.set(product.currency, [...(byCurrency.get(product.currency) ?? []), product])
      const lines = [...byCurrency.entries()].map(([currency, rows]) => {
        const sorted = [...rows].sort((a, b) => a.price - b.price)
        const cheapest = sorted[0]
        const dearest = sorted[sorted.length - 1]
        const average = rows.reduce((total, row) => total + row.price, 0) / rows.length
        if (rows.length === 1) return `${cheapest.name} is ${money(cheapest.price, currency)}.`
        return `${plural(rows.length, 'product')} from ${money(cheapest.price, currency)} (${cheapest.name}) to ${money(dearest.price, currency)} (${dearest.name}), about ${money(Math.round(average * 100) / 100, currency)} on average.`
      })
      return `Your prices${where}: ${lines.join(' ')} The full list is on the Products page.`
    }
    case 'product_count': {
      const products = (await loader.products()).filter((p) => p.status !== 'archived')
      const live = products.filter((p) => p.status === 'active').length
      return products.length ? `You have ${plural(products.length, 'product')}${where}${live !== products.length ? `, ${live} of them active` : ''}.` : `You have no products${where} yet.`
    }
    case 'list_products': {
      const products = (await loader.products()).filter((p) => p.status !== 'archived')
      if (!products.length) return `You have no products${where} yet.`
      const shown = products.slice(0, 10).map((p) => `${p.name} (${money(p.price, p.currency)})`)
      return `Your products${where}: ${shown.join(', ')}${products.length > 10 ? `, and ${products.length - 10} more` : ''}.`
    }
    case 'low_stock': {
      const tracked = (await loader.products()).filter((p) => p.trackInventory && p.quantity !== null && p.status !== 'archived')
      if (!tracked.length) return 'None of your products track stock yet, so I can’t tell what’s running low. You can turn on stock counts on the Products page.'
      const out = tracked.filter((p) => (p.quantity as number) <= 0)
      const low = tracked.filter((p) => (p.quantity as number) > 0 && (p.quantity as number) <= LOW_STOCK_AT)
      if (!out.length && !low.length) return `Nothing is running low${where}. Every product that tracks stock has more than ${LOW_STOCK_AT} left.`
      const parts: string[] = []
      if (out.length) parts.push(`Out of stock: ${out.map((p) => p.name).join(', ')}.`)
      if (low.length) parts.push(`Running low: ${low.map((p) => `${p.name} (${p.quantity} left)`).join(', ')}.`)
      return parts.join(' ')
    }
    case 'top_products': {
      const orders = (await loader.orders()).filter(isPaid)
      const sold = new Map<string, { units: number; revenue: number; currency: string }>()
      for (const order of orders) {
        for (const item of itemsOf(order.items)) {
          const name = item.productName?.trim() || 'Product'
          const quantity = Number(item.quantity ?? 1) || 1
          const entry = sold.get(name) ?? { units: 0, revenue: 0, currency: order.currency }
          entry.units += quantity
          entry.revenue += (Number(item.price ?? 0) || 0) * quantity
          sold.set(name, entry)
        }
      }
      if (!sold.size) return `No paid orders yet${where}, so there’s no best seller to show. Once customers start buying I’ll tell you what moves most.`
      const ranked = [...sold.entries()].sort((a, b) => b[1].units - a[1].units || b[1].revenue - a[1].revenue).slice(0, 5)
      return `Your best sellers${where}: ${ranked.map(([name, v]) => `${name} (${plural(v.units, 'sale')}, ${money(Math.round(v.revenue * 100) / 100, v.currency)})`).join(', ')}.`
    }
    case 'order_count': {
      const { from, to, label } = windowBounds(intent.window, now)
      const orders = (await loader.orders(from)).filter((o) => !to || o.createdAt < to)
      if (!orders.length) return `No orders ${label}${where}.`
      const paid = orders.filter(isPaid).length
      return `${plural(orders.length, 'order')} ${label}${where}: ${paid} paid${orders.length - paid ? `, ${orders.length - paid} waiting for payment` : ''}.`
    }
    case 'recent_orders': {
      const orders = (await loader.orders()).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 5)
      if (!orders.length) return `No orders yet${where}. They’ll show up here and on the Orders page as soon as a customer checks out.`
      const lines = orders.map((o) => `${o.customerName || o.customerEmail} · ${money(o.totalAmount, o.currency)} · ${o.status} · ${o.createdAt.toISOString().slice(0, 10)}`)
      return `Your latest orders${where}:\n${lines.map((l) => `• ${l}`).join('\n')}`
    }
    case 'to_fulfil': {
      const waiting = (await loader.orders()).filter((o) => ['paid', 'pending', 'processing'].includes(o.status) && isPaid(o))
      return waiting.length ? `${plural(waiting.length, 'paid order')} ${waiting.length === 1 ? 'is' : 'are'} waiting to be shipped${where}. Open the Orders page to mark them as shipped.` : `Nothing is waiting to be shipped${where}. You’re all caught up.`
    }
    case 'sales': {
      const { from, to, label } = windowBounds(intent.window, now)
      const paid = (await loader.orders(from)).filter((o) => isPaid(o) && (!to || o.createdAt < to))
      if (!paid.length) return `No paid orders ${label}${where}.`
      const received = moneyByCurrency(paid.map((o) => ({ amount: o.merchantAmount as number, currency: o.currency })))
      return `${plural(paid.length, 'paid order')} ${label}${where}. You’ve received ${received}, after Seltra’s 2% fee.`
    }
    case 'customer_count': {
      const customers = await loader.customers()
      if (!customers.length) return `You have no customers yet${where}. They’re added automatically when someone checks out.`
      const recent = customers.filter((c) => c.createdAt.getTime() >= now.getTime() - 30 * DAY).length
      return `You have ${plural(customers.length, 'customer')}${where}, ${recent} of them new in the last 30 days.`
    }
    case 'top_customers': {
      const orders = (await loader.orders()).filter(isPaid)
      if (!orders.length) return `No customer has paid yet${where}, so there’s nobody to rank. I’ll show who buys the most once orders come in.`
      const people = new Map<string, { name: string; orders: number; spent: Array<{ amount: number; currency: string }> }>()
      for (const order of orders) {
        const key = order.customerEmail.toLowerCase()
        const entry = people.get(key) ?? { name: order.customerName || order.customerEmail, orders: 0, spent: [] }
        entry.orders += 1
        entry.spent.push({ amount: order.totalAmount, currency: order.currency })
        people.set(key, entry)
      }
      const ranked = [...people.values()].sort((a, b) => b.orders - a.orders).slice(0, 5)
      const repeat = [...people.values()].filter((p) => p.orders > 1).length
      return `Your top customers${where}: ${ranked.map((p) => `${p.name} (${plural(p.orders, 'order')}, ${moneyByCurrency(p.spent)})`).join(', ')}. ${plural(people.size, 'customer')} have bought so far, ${repeat} of them more than once.`
    }
    case 'buying_days': {
      const paid = (await loader.orders()).filter(isPaid)
      if (!paid.length) return `No paid orders yet${where}, so there’s no pattern to show. Once customers start buying I’ll tell you which days and hours are busiest.`
      const names = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']
      const byDay = new Array<number>(7).fill(0)
      const byHour = new Array<number>(24).fill(0)
      for (const order of paid) { byDay[order.createdAt.getUTCDay()] += 1; byHour[order.createdAt.getUTCHours()] += 1 }
      const days = byDay.map((count, day) => ({ day, count })).filter((d) => d.count > 0).sort((a, b) => b.count - a.count)
      const topDays = days.slice(0, 2).map((d) => `${names[d.day]} (${plural(d.count, 'order')})`).join(' and ')
      const hour = byHour.indexOf(Math.max(...byHour))
      const clock = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`
      const caution = paid.length < 10 ? ` That’s from only ${plural(paid.length, 'paid order')}, so treat it as a first hint, not a pattern.` : ''
      return `Your customers buy most on ${topDays}${where}, and the busiest hour is around ${clock(hour)} (Ghana time).${caution}`
    }
    case 'billing': {
      if (!loader.account) return null
      const info = await loader.account()
      const tier = info.plan === 'premium' || info.plan === 'pro' ? 'Premium' : 'Free'
      const lines: string[] = [tier === 'Free'
        ? 'You’re on the Free plan, so there’s no monthly charge. Seltra takes 2% of each order you sell, and that’s the only cost.'
        : 'You’re on the Premium plan. Seltra also takes 2% of each order you sell.']
      if (info.credits) {
        const c = info.credits
        const left = Math.round(c.left * 10) / 10
        const used = Math.round(c.used * 10) / 10
        lines.push(`AI credits: ${used} used of ${c.limit} ${c.period === 'month' ? 'this month' : 'today'}, ${left} left. ${c.period === 'month' ? `They reset on ${new Date(c.resetsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}.` : `They reset at ${new Date(c.resetsAt).toISOString().slice(11, 16)} UTC.`}${c.monthlyRemaining !== undefined && c.monthlyCap !== undefined ? ` The Free plan has a monthly cap of ${c.monthlyCap} credits, and ${Math.round(c.monthlyRemaining * 10) / 10} of them are still to be given out this month.` : ''}`)
      }
      lines.push(`Stores: ${info.storeCount} of ${info.maxStores} on your plan. Seltra counts usage in credits, not tokens, and chatting with me is free.`)
      return lines.join(' ')
    }
    case 'invoices': {
      if (!loader.invoices) return null
      const invoices = await loader.invoices()
      if (!invoices.length) return `You haven’t made any invoices yet${where}. Tell me who it’s for and what it’s for, for example “Send an invoice to ama@example.com for 2 tote bags”, and I’ll prepare it.`
      const open = invoices.filter((i) => i.status === 'sent' || i.status === 'overdue')
      const overdue = open.filter((i) => i.status === 'overdue' || (i.dueDate && i.dueDate.getTime() < now.getTime()))
      const paid = invoices.filter((i) => i.status === 'paid')
      const draft = invoices.filter((i) => i.status === 'draft').length
      const owed = open.length ? ` Waiting to be paid: ${moneyByCurrency(open.map((i) => ({ amount: i.total, currency: i.currency })))} across ${plural(open.length, 'invoice')}${overdue.length ? `, ${overdue.length} overdue` : ''}.` : ' Nothing is waiting to be paid.'
      return `You have ${plural(invoices.length, 'invoice')}${where}: ${paid.length} paid, ${open.length} sent${draft ? `, ${draft} draft` : ''}.${owed}`
    }
    case 'wallet': {
      if (!loader.wallet) return null
      const rows = await loader.wallet()
      const total = rows.filter((r) => r.balance > 0)
      if (!total.length) return `Nothing is waiting to be paid out${where} yet. Your balance grows as customers pay; Seltra pays it out to your payout account.`
      return `Your balance${where} is ${moneyByCurrency(total.map((r) => ({ amount: r.balance, currency: r.currency })))}, available for payout. You can set or change your payout account in Payments.`
    }
    case 'store_status': {
      const info = loader.storeInfo ?? []
      if (!info.length) return null
      return info.map((s) => `${s.name}: ${s.live && s.url ? `live at ${s.url}` : s.url ? `not published yet (it will be at ${s.url})` : 'not published yet'}.`).join(' ')
    }
    default:
      return null
  }
}

/**
 * A compact, factual summary of the merchant's business for the model to ground an answer in, when a question is
 * not one of the fixed lookups above. Lists are capped so it stays small; nothing here is invented.
 */
export async function commerceSnapshot(loader: CommerceLoader, now = new Date()): Promise<string> {
  if (!loader.storeNames.length) return 'The merchant has no store yet.'
  const lines: string[] = [`Stores: ${loader.storeNames.join(', ')}`]
  if (loader.storeInfo?.length) lines.push(...loader.storeInfo.map((s) => `  ${s.name}: ${s.live && s.url ? `live at ${s.url}` : 'not published'}`))
  const [products, orders, customers] = await Promise.all([loader.products(), loader.orders(), loader.customers()])
  const live = products.filter((p) => p.status !== 'archived')
  if (live.length) {
    lines.push(`Products (${live.length}):`)
    for (const p of live.slice(0, 25)) lines.push(`  ${p.name} - ${money(p.price, p.currency)}${p.trackInventory && p.quantity !== null ? `, ${p.quantity} in stock` : ''}`)
    if (live.length > 25) lines.push(`  and ${live.length - 25} more`)
  } else lines.push('Products: none yet')
  const paid = orders.filter(isPaid)
  const weekAgo = now.getTime() - 7 * DAY
  const paidWeek = paid.filter((o) => o.createdAt.getTime() >= weekAgo)
  lines.push(`Orders: ${orders.length} in total, ${paid.length} paid, ${orders.length - paid.length} not paid`)
  if (paid.length) {
    lines.push(`Received from paid orders (after Seltra's 2% fee): ${moneyByCurrency(paid.map((o) => ({ amount: o.merchantAmount as number, currency: o.currency })))} in total, ${moneyByCurrency(paidWeek.map((o) => ({ amount: o.merchantAmount as number, currency: o.currency })))} in the last 7 days`)
    lines.push('Latest orders:')
    for (const o of [...orders].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 5)) lines.push(`  ${o.createdAt.toISOString().slice(0, 10)} ${o.customerName || o.customerEmail} ${money(o.totalAmount, o.currency)} ${o.status}`)
  }
  lines.push(`Customers: ${customers.length}`)
  if (loader.invoices) {
    const invoices = await loader.invoices()
    if (invoices.length) lines.push(`Invoices: ${invoices.length}, ${invoices.filter((i) => i.status === 'paid').length} paid, ${invoices.filter((i) => i.status === 'sent' || i.status === 'overdue').length} waiting to be paid`)
  }
  if (loader.account) {
    const a = await loader.account()
    lines.push(`Plan: ${a.plan === 'premium' || a.plan === 'pro' ? 'Premium' : 'Free'}, ${a.storeCount} of ${a.maxStores} stores${a.credits ? `; AI credits ${Math.round(a.credits.used * 10) / 10} used of ${a.credits.limit}, ${Math.round(a.credits.left * 10) / 10} left` : ''}`)
  }
  return lines.join('\n')
}
