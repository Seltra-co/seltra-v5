/**
 * Things a merchant asks Seltra to DO for their business, in plain words: send an invoice, message customers.
 * Nothing here sends anything. A request is turned into a proposal the merchant must confirm; only the confirm
 * step (signed, single use, short lived, bound to the merchant) calls the invoice and marketing services.
 *
 * No model is involved. A request that cannot be understood safely returns a plain question, never a guess.
 */
import { detectCommerceIntent } from './commerce-answers'
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto'

export type InvoiceLine = { description: string; quantity: number; unitPrice: number }
export type InvoiceProposal = {
  type: 'send_invoice'
  tenantId: string
  storeName: string
  customerName: string
  customerEmail: string
  currency: string
  items: InvoiceLine[]
  total: number
}
export type MessageProposal = {
  type: 'message_customers'
  tenantId: string
  storeName: string
  channels: Array<'email' | 'sms'>
  subject: string
  message: string
  /** Customers who opted in to marketing and can be reached on every chosen channel, counted when proposed. */
  recipients: { email: number; sms: number }
}
export type Proposal = InvoiceProposal | MessageProposal

export type ActionProduct = { name: string; price: number }
export type ActionStore = { id: string; name: string; storeUrl?: string | null; currency: string }
export type ActionContext = {
  stores: ActionStore[]
  /** The store the chat is open in, when it is one. */
  currentStoreId?: string
  /** The merchant's own sign-in details, for "send me an invoice". */
  owner?: { email: string; name?: string | null }
  /** The most recent customer address the merchant mentioned in this chat, for "send him…". */
  lastCustomerEmail?: string
  /** Active products of a store with their prices. Read only when an invoice is being prepared. */
  products: (tenantId: string) => Promise<ActionProduct[]>
  /** Opted-in customers with an address / a phone, per store. Read only when a message is proposed. */
  audience: (tenantId: string) => Promise<{ email: number; sms: number }>
}

export type ActionResult =
  | { kind: 'none' }
  | { kind: 'ask'; reply: string }
  | { kind: 'proposal'; reply: string; proposal: Proposal }

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i
const clean = (text: string) => text.replace(/\s+/g, ' ').trim()
const money = (value: number, currency: string) => `${currency} ${Number.isInteger(value) ? value : value.toFixed(2)}`
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

function pickStore(text: string, context: ActionContext): { store?: ActionStore; ask?: string } {
  if (!context.stores.length) return { ask: 'You don’t have a store yet, so there’s nothing to send from. Switch to Build and make your first one.' }
  const named = context.stores.find((store) => text.toLowerCase().includes(store.name.toLowerCase()))
  if (named) return { store: named }
  if (context.stores.length === 1) return { store: context.stores[0] }
  const current = context.stores.find((store) => store.id === context.currentStoreId)
  if (current) return { store: current }
  return { ask: `Which store should this come from? You have ${context.stores.map((store) => store.name).join(', ')}. Say it again and include the store name.` }
}

/** "2 leather bags at 450", "3x wallet @ 120", "delivery 30", "Tote 450": the quantity and price of one invoice line. */
export function parseInvoiceLine(raw: string): InvoiceLine | null {
  const line = clean(raw.replace(/^[-•*]\s*/, ''))
  if (!line) return null
  let match = line.match(/^(\d+)\s*(?:x|×|pcs|pieces|units)?\s+(.+?)\s*(?:@|at|for|-|:|=)\s*(?:ghs|usd|gh₵|₵|\$)?\s*(\d+(?:\.\d{1,2})?)\s*(?:each|ea|per item|a piece)?$/i)
  if (match) return { quantity: Number(match[1]), description: match[2].trim(), unitPrice: Number(match[3]) }
  match = line.match(/^(.+?)\s*(?:@|at|for|-|:|=|x)\s*(?:ghs|usd|gh₵|₵|\$)?\s*(\d+(?:\.\d{1,2})?)$/i)
  if (match) return { quantity: 1, description: match[1].trim(), unitPrice: Number(match[2]) }
  match = line.match(/^(.+?)\s+(?:ghs|usd|gh₵|₵|\$)?\s*(\d+(?:\.\d{1,2})?)$/i)
  if (match && !/^\d+$/.test(match[1])) return { quantity: 1, description: match[1].trim(), unitPrice: Number(match[2]) }
  return null
}

const INVOICE_REQUEST = /\b(send|create|make|issue|raise|email)\b.*\binvoice\b/i

/** The things this file says when it needs more from the merchant. A reply to one of them continues the request. */
const ASKS = {
  invoiceWho: 'Who should the invoice go to? I need their email address.',
  invoiceWhat: 'What is the invoice for?',
  invoiceUnreadable: 'I couldn’t read',
  messageWhat: 'What should the message say?',
} as const
const INVOICE_ASK = /(Who should the invoice go to\?|What is the invoice for\?|I couldn’t read “|has a quantity or price I can’t use|Which product\(s\))/
const MESSAGE_ASK = /What should the message say\?/
const STORE_ASK = /Which store should this come from/

const CANCEL = /^(cancel|never ?mind|forget it|stop|no thanks|no|dont|don't)\b/i
const PRONOUN_CUSTOMER = /\b(him|her|them|the customer|that (email|address|customer)|same (email|address|customer))\b/i
const SAMPLE = /\b(sample|example|any|some|a)\s+(of\s+)?(my\s+)?products?\b|\bproducts?\s+(sample|example)\b|\bsample\b|\bexample\b/i

export type Turn = { role: 'user' | 'assistant'; content: string }

/** Is the merchant answering a question this file just asked? Then their reply continues that request. */
export function pendingRequest(history: Turn[] = []): { kind: 'invoice' | 'message'; earlier: string[] } | null {
  const turns = history.filter((turn) => turn.content?.trim())
  const last = turns[turns.length - 1]
  if (!last || last.role !== 'assistant') return null
  const isAsk = (content: string) => INVOICE_ASK.test(content) || MESSAGE_ASK.test(content) || STORE_ASK.test(content)
  if (!isAsk(last.content)) return null
  // The merchant's earlier words in this same request, oldest first, back to where it began.
  const earlier: string[] = []
  for (let i = turns.length - 2; i >= 0 && earlier.length < 4; i -= 1) {
    const turn = turns[i]
    if (turn.role === 'user') earlier.unshift(turn.content)
    else if (!isAsk(turn.content)) break
  }
  if (!earlier.length) return null
  // Which request is this? The kind of ask says so, except for the shared "which store" question: the earlier words do.
  const kind = INVOICE_ASK.test(last.content) ? 'invoice' : MESSAGE_ASK.test(last.content) ? 'message' : earlier.some((t) => INVOICE_REQUEST.test(t)) ? 'invoice' : earlier.some((t) => MESSAGE_REQUEST.test(t)) ? 'message' : null
  return kind ? { kind, earlier } : null
}

const nameWords = (name: string) => name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1)

/** The catalog products a piece of text names. A product matches when all of its words appear in the text. */
function catalogMatch(piece: string, catalog: ActionProduct[]): ActionProduct | null {
  const text = piece.toLowerCase().replace(/[^a-z0-9\s]/g, ' ')
  const hits = catalog.filter((p) => nameWords(p.name).every((word) => new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`).test(text)))
  // The most specific (longest) name wins, so "Leather Tote Large" beats "Leather Tote".
  return hits.sort((a, b) => b.name.length - a.name.length)[0] ?? null
}

/**
 * A catalog product named in a line, with the quantity and price around it. The product's own name is taken out first,
 * so a name that ends in a number ("Air Stride 2") is not read as a quantity or a price.
 */
function catalogLine(piece: string, product: ActionProduct): InvoiceLine {
  const escaped = product.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
  const rest = clean(piece.replace(new RegExp(escaped, 'ig'), ' '))
  const priced = rest.match(/(?:@|\bat\b|\bfor\b|\beach\b|=)\s*(?:ghs|usd|gh₵|₵|\$)?\s*(\d+(?:\.\d{1,2})?)/i)
  const unitPrice = priced ? Number(priced[1]) : product.price
  const left = priced ? rest.replace(priced[0], ' ') : rest
  const quantity = Number(left.match(/(?:^|\s)(\d{1,4})\s*(?:x|×|pcs|pieces|units)?(?:\s|$)/i)?.[1] ?? left.match(/(?:x|×)\s*(\d{1,4})\b/i)?.[1] ?? 1) || 1
  return { description: product.name, quantity, unitPrice }
}

function catalogList(catalog: ActionProduct[], currency: string) {
  return catalog.slice(0, 6).map((p) => `${p.name} (${money(p.price, currency)})`).join(', ')
}

/** Text that describes the items of an invoice, with the address, the lead-in and filler words taken out. */
function itemBody(raw: string) {
  let body = raw.replace(EMAIL, ' ')
  body = body.replace(/^.*?\binvoice\b/is, '')
  body = body.replace(/^\s*to\b[^\d\n]*\n/i, '')
  // The address was taken out, so "to <address> for X" is now "to for X": drop that stray "to".
  body = body.replace(/^\s*to\s+(?=(?:on|for|of|with)\b)/i, '')
  body = body.replace(/\bto\s+[A-Za-z][A-Za-z'’.\s-]{0,40}$/i, '').replace(/\b(to|for)\s*$/i, '')
  body = body.replace(/^\s*(?:of|for|with|containing|on|:)\s+/i, '').replace(/^\s*to\s+[^,:\n]*?(?=\s(?:for|of|with|on)\s)/i, '').replace(/^\s*(?:for|of|with|on)\s+/i, '')
  body = body.replace(/^\s*(?:please\s+)?(?:see|check|look at|open)\s+my\s+(?:store|shop|catalog(?:ue)?|products)\s*(?:and\s*)?/i, '')
  body = body.replace(/^\s*(?:please\s+)?(?:send|email|bill|invoice)\s+(?:him|her|them|it|me)\s*(?:an?\s+invoice\s*)?(?:for|of|with|on)?\s*/i, '')
  return body.replace(/^\s*(?:the|these|those)\s+/i, '').trim()
}

async function proposeInvoice(text: string, context: ActionContext, prior: string[] = []): Promise<ActionResult> {
  const everything = [...prior, text]
  const format = 'Tell me like this: “Send an invoice to ama@example.com for 2 leather bags at 450 and delivery at 30”. You can also name a product from your catalog, and put each item on its own line.'
  // Who: an address in this message, else one given earlier in this request, else "me".
  let email = text.match(EMAIL)?.[0] ?? [...prior].reverse().map((t) => t.match(EMAIL)?.[0]).find(Boolean)
  let customerName = ''
  if (!email && /\b(send me|to me|for me|myself)\b/i.test(everything.join(' ')) && context.owner?.email) { email = context.owner.email; customerName = context.owner.name || '' }
  if (!email && PRONOUN_CUSTOMER.test(text) && context.lastCustomerEmail) email = context.lastCustomerEmail
  if (!email) return { kind: 'ask', reply: `${ASKS.invoiceWho} ${format}` }

  const picked = pickStore(everything.join(' '), context)
  if (!picked.store) return { kind: 'ask', reply: picked.ask as string }
  const store = picked.store
  const catalog = (await context.products(store.id)).filter((p) => p.price > 0)
  // "from Like Nike Project", "at Leather Co": naming the store is not part of the items.
  const withoutStores = (value: string) => context.stores.reduce((acc, s) => acc.replace(new RegExp(`\\b(?:from|at|in|via|using)\\s+${s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:'s)?`, 'ig'), ' '), value).replace(/[ \t]{2,}/g, ' ')

  if (!customerName) {
    const nameMatch = everything.join(' ').match(/\bto\s+([A-Za-z][A-Za-z'’.-]*(?:\s+[A-Za-z][A-Za-z'’.-]*){0,2})(?:\s+|\s*[<(,]\s*)[a-z0-9._%+-]+@/i)
    customerName = (nameMatch?.[1] ?? '').trim() || email.split('@')[0].replace(/[._+-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  }

  // What: the items in this message; if none, those in an earlier message of the same request.
  let body = itemBody(withoutStores(text))
  if (!body) for (const earlier of [...prior].reverse()) { body = itemBody(withoutStores(earlier)); if (body) break }
  if (!body) return { kind: 'ask', reply: `${ASKS.invoiceWhat} ${catalog.length ? `Your products: ${catalogList(catalog, store.currency)}. Say “Send an invoice to ${email} for 2 ${catalog[0].name}”, or give your own items and prices.` : format}` }

  const pieces = body.split(/\n|;|,|\band\b|\+/i).map((piece) => piece.trim()).filter(Boolean)
  const items: InvoiceLine[] = []
  const notes: string[] = []
  for (const piece of pieces) {
    // A product named from the catalog comes first, so a name ending in a number is not split into a quantity or a price.
    // A price typed next to it ("Accra Tote at 90") still wins over the catalog price.
    const named = catalogMatch(piece, catalog)
    if (named) { items.push(catalogLine(piece, named)); continue }
    const explicit = parseInvoiceLine(piece)
    if (explicit) { items.push(explicit); continue }
    if (SAMPLE.test(piece) && catalog.length) {
      const many = /\bproducts\b/i.test(piece)
      const chosen = catalog.slice(0, many ? 3 : 1)
      for (const product of chosen) items.push({ description: product.name, quantity: 1, unitPrice: product.price })
      notes.push(`I used ${chosen.map((p) => p.name).join(', ')} from your catalog as the sample`)
      continue
    }
    const hint = catalog.length ? ` Which product(s)? Your products: ${catalogList(catalog, store.currency)}.` : ''
    return { kind: 'ask', reply: `${ASKS.invoiceUnreadable} “${clean(piece).slice(0, 60)}” as an item with a price.${hint} ${format}` }
  }
  for (const item of items) {
    if (!(item.quantity > 0 && item.quantity <= 10_000) || !(item.unitPrice > 0 && item.unitPrice <= 10_000_000)) return { kind: 'ask', reply: `“${item.description}” has a quantity or price I can’t use. ${format}` }
  }
  if (!items.length) return { kind: 'ask', reply: `${ASKS.invoiceWhat} ${format}` }
  if (items.length > 30) return { kind: 'ask', reply: 'That’s more than 30 items. Send me the first 30, or create the invoice from the Invoices page.' }

  const total = round2(items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0))
  const lines = items.map((item) => `• ${item.quantity} × ${item.description} at ${money(item.unitPrice, store.currency)}`).join('\n')
  const proposal: InvoiceProposal = { type: 'send_invoice', tenantId: store.id, storeName: store.name, customerName, customerEmail: email.toLowerCase(), currency: store.currency, items, total }
  return {
    kind: 'proposal', proposal,
    reply: `Ready to email an invoice from ${store.name} to ${customerName} (${proposal.customerEmail}):\n${lines}\nTotal: ${money(total, store.currency)}.${notes.length ? `\n${notes.join('. ')}. Cancel if that isn’t what you meant.` : ''}\nNothing is sent until you confirm.`,
  }
}

const MESSAGE_REQUEST = /\b(message|email|e-mail|sms|text|whatsapp|notify|tell|send)\b.*\b(all\b.*\b)?(my\s+)?(customers?|buyers?|clients?|shoppers?|subscribers?)\b/i

async function proposeMessage(text: string, context: ActionContext): Promise<ActionResult> {
  const picked = pickStore(text, context)
  if (!picked.store) return { kind: 'ask', reply: picked.ask as string }
  const store = picked.store
  const lower = text.toLowerCase()
  const wantsSms = /\b(sms|text message|texts?|by text)\b/.test(lower)
  const wantsEmail = /\b(email|e-mail|mail)\b/.test(lower) || !wantsSms
  const channels: Array<'email' | 'sms'> = [...(wantsEmail ? ['email' as const] : []), ...(wantsSms ? ['sms' as const] : [])]
  if (/\bwhatsapp\b/.test(lower) && !wantsSms && !/\bemail\b/.test(lower)) return { kind: 'ask', reply: 'I can message your customers by email or SMS. WhatsApp isn’t available yet. Which would you like?' }

  // The merchant's own words win: text in quotes, or after a colon. Otherwise a short draft from the topic.
  const quoted = text.match(/[“"]([^”"]{5,600})[”"]/)?.[1] ?? text.match(/:\s*([\s\S]{5,600})$/)?.[1]
  const topic = clean(text.match(/\b(?:about|for|on|regarding|announcing|telling them about)\s+([^:"“]{3,80})/i)?.[1] ?? '').replace(/[.!?]+$/, '')
  let message = quoted ? clean(quoted) : ''
  let subject = ''
  if (!message) {
    if (!topic) return { kind: 'ask', reply: ASKS.messageWhat + ' Write it after a colon, for example: “Email all my customers: Black Friday is here, everything is 20% off until Sunday.” Or tell me the topic and I’ll draft it for you to check.' }
    const link = store.storeUrl ? ` See what’s new: ${store.storeUrl}` : ''
    message = `Hi! ${store.name} has news about ${topic}.${link}`
    subject = `${store.name}: ${topic}`
  } else {
    subject = topic ? `${store.name}: ${topic}` : `A message from ${store.name}`
  }
  subject = subject.slice(0, 120)
  if (message.length > 600) return { kind: 'ask', reply: 'That message is too long to send as a text or a short email. Keep it under 600 characters.' }

  const audience = await context.audience(store.id)
  const reach = channels.map((channel) => ({ channel, count: audience[channel] }))
  if (reach.every((r) => r.count === 0)) {
    return { kind: 'ask', reply: `No customers of ${store.name} can be reached that way yet. I only message people who agreed to marketing at checkout, and who have ${channels.includes('sms') ? 'a phone number' : 'an email address'} on file.` }
  }
  // A channel nobody can be reached on is dropped, so confirming never half-fails.
  const usable = channels.filter((channel) => audience[channel] > 0)
  const skipped = channels.filter((channel) => audience[channel] === 0).map((channel) => (channel === 'sms' ? 'SMS (no customer has a phone number)' : 'email'))
  const proposal: MessageProposal = { type: 'message_customers', tenantId: store.id, storeName: store.name, channels: usable, subject, message, recipients: audience }
  const who = usable.map((channel) => `${audience[channel]} by ${channel === 'sms' ? 'SMS' : 'email'}`).join(' and ')
  return {
    kind: 'proposal', proposal,
    reply: `Ready to message ${store.name} customers: ${who}.\n${usable.includes('email') ? `Subject: ${subject}\n` : ''}Message: “${message}”\n${skipped.length ? `Skipping ${skipped.join(' and ')}.\n` : ''}I only message customers who agreed to marketing. Nothing is sent until you confirm.`,
  }
}

/** Cheap check, no database: could this message be an action request? Only then is anything looked up. */
export function looksLikeAction(text: string, history: Turn[] = []): boolean {
  const raw = text.trim()
  if (!raw || raw.length > 1_500) return false
  if (pendingRequest(history)) return true
  return INVOICE_REQUEST.test(raw) || (MESSAGE_REQUEST.test(raw) && !/^(how|what|why|can i|could i|is it|do you|does)\b/i.test(raw))
}

/** Is this an action request, and if so what exactly would it do? */
export async function proposeAction(text: string, context: ActionContext, history: Turn[] = []): Promise<ActionResult> {
  const raw = text.trim()
  if (!raw || raw.length > 1_500) return { kind: 'none' }
  const pending = pendingRequest(history)
  const isNewRequest = INVOICE_REQUEST.test(raw) || MESSAGE_REQUEST.test(raw)
  if (pending && !isNewRequest) {
    if (CANCEL.test(raw)) return { kind: 'ask', reply: 'Okay, I won’t send anything.' }
    // A different question, not an answer to ours: leave the request and answer the question.
    if (raw.length > 400 || detectCommerceIntent(raw) || (raw.endsWith('?') && !/\b(product|price|item)\b/i.test(raw))) return { kind: 'none' }
    return pending.kind === 'invoice' ? proposeInvoice(raw, context, pending.earlier) : proposeMessage(`${pending.earlier.join(' ')}: ${raw}`, context)
  }
  if (INVOICE_REQUEST.test(raw)) return proposeInvoice(raw, context, pending?.kind === 'invoice' ? pending.earlier : [])
  // "how do I message my customers?" is a question, not a request.
  if (MESSAGE_REQUEST.test(raw) && !/^(how|what|why|can i|could i|is it|do you|does)\b/i.test(raw)) return proposeMessage(raw, context)
  return { kind: 'none' }
}

// ───────────────────────── the confirm step: signed, single use, bound to the merchant ─────────────────────────

const TTL_MS = 15 * 60_000

function secret() {
  const value = process.env.JWT_SECRET
  if (!value && process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET is not set')
  return `commerce-action:${value || 'change-me'}`
}

const b64 = (value: Buffer | string) => Buffer.from(value).toString('base64url')

export function signProposal(proposal: Proposal, userId: string, now = Date.now()): { token: string; id: string } {
  const id = randomUUID()
  const body = b64(JSON.stringify({ id, userId, exp: now + TTL_MS, proposal }))
  const signature = b64(createHmac('sha256', secret()).update(body).digest())
  return { token: `${body}.${signature}`, id }
}

export type OpenedProposal = { id: string; proposal: Proposal }

/** The proposal inside a token, if it is genuine, unexpired and was issued to this very merchant. */
export function openProposal(token: unknown, userId: string, now = Date.now()): OpenedProposal | null {
  if (typeof token !== 'string' || token.length > 20_000) return null
  const [body, signature] = token.split('.')
  if (!body || !signature) return null
  const expected = createHmac('sha256', secret()).update(body).digest()
  let given: Buffer
  try { given = Buffer.from(signature, 'base64url') } catch { return null }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { id?: string; userId?: string; exp?: number; proposal?: Proposal }
    if (!parsed.id || parsed.userId !== userId || typeof parsed.exp !== 'number' || parsed.exp < now || !parsed.proposal) return null
    return { id: parsed.id, proposal: parsed.proposal }
  } catch { return null }
}

/** A stable UUID derived from the proposal id, so a second confirm lands on the same database row instead of making another. */
export function idempotentUuid(proposalId: string, purpose: string): string {
  const hex = createHash('sha256').update(`${purpose}:${proposalId}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
