/**
 * Things a merchant asks Seltra to DO for their business, in plain words: send an invoice, message customers.
 * Nothing here sends anything. A request is turned into a proposal the merchant must confirm; only the confirm
 * step (signed, single use, short lived, bound to the merchant) calls the invoice and marketing services.
 *
 * No model is involved. A request that cannot be understood safely returns a plain question, never a guess.
 */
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

export type ActionStore = { id: string; name: string; storeUrl?: string | null; currency: string }
export type ActionContext = {
  stores: ActionStore[]
  /** The store the chat is open in, when it is one. */
  currentStoreId?: string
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

async function proposeInvoice(text: string, context: ActionContext): Promise<ActionResult> {
  const email = text.match(EMAIL)?.[0]
  const format = 'Tell me like this: “Send an invoice to ama@example.com for 2 leather bags at 450 and delivery at 30”. You can put each item on its own line.'
  if (!email) return { kind: 'ask', reply: `Who should the invoice go to? I need their email address. ${format}` }
  const picked = pickStore(text, context)
  if (!picked.store) return { kind: 'ask', reply: picked.ask as string }

  // Everything between "invoice" (or "of"/"for") and the address is the list of items; a name may come with "to <Name>".
  const nameMatch = text.match(/\bto\s+([A-Za-z][A-Za-z'’.-]*(?:\s+[A-Za-z][A-Za-z'’.-]*){0,2})(?:\s+|\s*[<(,]\s*)[a-z0-9._%+-]+@/i)
  const customerName = (nameMatch?.[1] ?? '').trim() || email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  let body = text.replace(EMAIL, ' ')
  body = body.replace(/^.*?\binvoice\b/i, '')
  // "to Ama" alone on the first line, with the items on the lines below.
  body = body.replace(/^\s*to\b[^\d\n]*\n/i, '')
  body = body.replace(/\bto\s+[A-Za-z][A-Za-z'’.\s-]{0,40}$/i, '').replace(/\b(to|for)\s*$/i, '')
  body = body.replace(/^\s*(?:of|for|with|containing|:)\s+/i, '').replace(/^\s*to\s+[^,:\n]*?(?=\s(?:for|of|with)\s)/i, '').replace(/^\s*(?:for|of|with)\s+/i, '')
  const pieces = body.split(/\n|;|,|\band\b|\+/i).map((piece) => piece.trim()).filter(Boolean)
  const items: InvoiceLine[] = []
  for (const piece of pieces) {
    const parsed = parseInvoiceLine(piece)
    if (!parsed) return { kind: 'ask', reply: `I couldn’t read “${clean(piece).slice(0, 60)}” as an item with a price. ${format}` }
    if (!(parsed.quantity > 0 && parsed.quantity <= 10_000) || !(parsed.unitPrice > 0 && parsed.unitPrice <= 10_000_000)) return { kind: 'ask', reply: `“${parsed.description}” has a quantity or price I can’t use. ${format}` }
    items.push(parsed)
  }
  if (!items.length) return { kind: 'ask', reply: `What is the invoice for? ${format}` }
  if (items.length > 30) return { kind: 'ask', reply: 'That’s more than 30 items. Send me the first 30, or create the invoice from the Invoices page.' }
  const total = round2(items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0))
  const store = picked.store
  const lines = items.map((item) => `• ${item.quantity} × ${item.description} at ${money(item.unitPrice, store.currency)}`).join('\n')
  const proposal: InvoiceProposal = { type: 'send_invoice', tenantId: store.id, storeName: store.name, customerName, customerEmail: email.toLowerCase(), currency: store.currency, items, total }
  return {
    kind: 'proposal', proposal,
    reply: `Ready to email an invoice from ${store.name} to ${customerName} (${proposal.customerEmail}):\n${lines}\nTotal: ${money(total, store.currency)}.\nNothing is sent until you confirm.`,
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
    if (!topic) return { kind: 'ask', reply: 'What should the message say? Write it after a colon, for example: “Email all my customers: Black Friday is here, everything is 20% off until Sunday.” Or tell me the topic and I’ll draft it for you to check.' }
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
export function looksLikeAction(text: string): boolean {
  const raw = text.trim()
  if (!raw || raw.length > 1_500) return false
  return INVOICE_REQUEST.test(raw) || (MESSAGE_REQUEST.test(raw) && !/^(how|what|why|can i|could i|is it|do you|does)\b/i.test(raw))
}

/** Is this an action request, and if so what exactly would it do? */
export async function proposeAction(text: string, context: ActionContext): Promise<ActionResult> {
  const raw = text.trim()
  if (!raw || raw.length > 1_500) return { kind: 'none' }
  if (INVOICE_REQUEST.test(raw)) return proposeInvoice(raw, context)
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
