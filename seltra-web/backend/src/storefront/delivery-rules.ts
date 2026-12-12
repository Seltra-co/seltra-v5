// How a store charges for delivery. The merchant decides this (in the planner's questions, in later chat, or in the
// dashboard) and the server applies it at checkout, so the amount a customer pays never depends on what a
// generated page happens to calculate. Pure functions only: no database, easy to test.

export type DeliveryZone = { id: string; label: string; fee: number; areas: string[] }

export type DeliveryRules = {
  /** free: no delivery charge; flat: one fee; zones: a fee per area; pickup: customers collect, nothing to deliver. */
  mode: 'free' | 'flat' | 'zones' | 'pickup'
  fee?: number
  /** A basket whose products add up to at least this much is delivered free. */
  freeOver?: number
  zones?: DeliveryZone[]
  /** Fee for anywhere not named in a zone ("elsewhere", "other regions"). */
  otherFee?: number
  currency: 'GHS'
  /** Where the rules came from: the planner's answers or chat, or the merchant editing them. A merchant's edit always wins. */
  source: 'planner' | 'merchant'
  updatedAt?: string
}

export type DeliveryQuote = { fee: number; label: string; freeApplied: boolean; zone?: string }

const MAX_FEE = 5000
const CURRENCY = '(?:GH[S₵C]|₵|cedis?|ghc)'
const AMOUNT = `(?:${CURRENCY}\\s*)?(\\d+(?:[.,]\\d{1,2})?)\\s*(?:${CURRENCY})?`
const num = (value: string) => Number(value.replace(',', '.'))
const clean = (value: number) => (Number.isFinite(value) && value >= 0 && value <= MAX_FEE ? Math.round(value * 100) / 100 : undefined)

const OTHER_AREA = /^(?:elsewhere|everywhere else|anywhere else|other (?:regions?|areas?|towns?|cities)|the rest|rest of (?:ghana|the country)|outside\b.*|all other.*|nationwide|everywhere)$/i

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'zone'
}

function freeOverOf(text: string): number | undefined {
  const match = text.match(new RegExp(`free[^.\\n]{0,40}?(?:over|above|from|for orders? (?:of|over|above)|when (?:the )?(?:basket|order|total|you spend)[^.\\d]{0,20}(?:is|reaches|over|above)?)\\s*${AMOUNT}`, 'i'))
    ?? text.match(new RegExp(`(?:orders?|baskets?|spend(?:ing)?)\\s*(?:of|over|above)\\s*${AMOUNT}[^.\\n]{0,30}?(?:get|ship|deliver|are)[^.\\n]{0,20}?free`, 'i'))
  return match ? clean(num(match[1])) : undefined
}

/**
 * Reads delivery pricing out of what a merchant wrote: "GH₵ 30, free over GH₵ 300", "Tamale 20, Accra 35,
 * elsewhere 50", "free delivery", "pickup only". Returns null when the text does not describe a price at all, so a
 * stray remark never changes what customers pay.
 */
export function parseDeliveryRules(input: string, source: DeliveryRules['source'] = 'planner'): DeliveryRules | null {
  const text = input.replace(/\(e\.g\.[^)]*\)/gi, ' ').replace(/\s+/g, ' ').trim()
  if (!text) return null
  const base = { currency: 'GHS' as const, source }

  if (/\b(?:pick[-\s]?up|collection|collect)\s+only\b|\bno delivery\b|\bwe do not deliver\b|\bwe don't deliver\b/i.test(text)) return { mode: 'pickup', ...base }

  const freeOver = freeOverOf(text)
  // Zones: several "<place> <price>" pairs separated by commas, semicolons or line breaks.
  const segments = input.replace(/\(e\.g\.[^)]*\)/gi, ' ').split(/[;\n,]|\band\b/i).map((part) => part.trim()).filter(Boolean)
  const zones: DeliveryZone[] = []
  let otherFee: number | undefined
  for (const segment of segments) {
    if (/\bfree\b.*\b(?:over|above)\b/i.test(segment)) continue
    const pair = segment.match(new RegExp(`^(?:delivery\\s+(?:to|in)\\s+|within\\s+|in\\s+|to\\s+)?([A-Za-z][A-Za-z .&'/-]{1,40}?)\\s*(?:[:=–-]|is|costs?|at)?\\s*${AMOUNT}$`, 'i'))
    if (!pair) continue
    const label = pair[1].trim().replace(/\s+/g, ' ')
    const fee = clean(num(pair[2]))
    if (fee === undefined || /^(?:delivery|shipping|flat|fee|standard|price|cost|free|over|above|orders?)$/i.test(label)) continue
    if (OTHER_AREA.test(label)) otherFee = fee
    else zones.push({ id: slug(label), label: label.replace(/\b\w/g, (c) => c.toUpperCase()), fee, areas: label.split(/\s*(?:\/|&)\s*/).map((area) => area.trim().toLowerCase()).filter(Boolean) })
  }
  if (zones.length >= 2 || (zones.length === 1 && otherFee !== undefined)) {
    return { mode: 'zones', zones, ...(otherFee !== undefined ? { otherFee } : {}), ...(freeOver !== undefined ? { freeOver } : {}), ...base }
  }

  if (/\bfree (?:delivery|shipping)\b|\bdeliver(?:y)? is free\b|\bwe deliver for free\b/i.test(text) && freeOver === undefined) return { mode: 'free', ...base }

  // One flat fee: the first price that is not the free-over threshold.
  const prices = [...text.matchAll(new RegExp(AMOUNT, 'gi'))].map((match) => ({ value: clean(num(match[1])), at: match.index ?? 0 })).filter((entry) => entry.value !== undefined)
  const fee = prices.find((entry) => entry.value !== freeOver || prices.length === 1)?.value
  if (fee === undefined) return null
  if (freeOver !== undefined && fee === freeOver && prices.length === 1) return null
  return { mode: 'flat', fee, ...(freeOver !== undefined ? { freeOver } : {}), ...base }
}

/**
 * The delivery fee for one basket. `subtotal` is the products' price total. An address that matches no zone pays the
 * "elsewhere" fee, or else the dearest zone, so a merchant is never undercharged by an unlisted town.
 */
export function quoteDelivery(rules: DeliveryRules | null | undefined, input: { subtotal: number; town?: string; address?: string }): DeliveryQuote {
  if (!rules || rules.mode === 'pickup' || rules.mode === 'free') return { fee: 0, label: rules?.mode === 'free' ? 'Free delivery' : 'No delivery charge', freeApplied: rules?.mode === 'free' }
  if (rules.freeOver !== undefined && input.subtotal >= rules.freeOver) return { fee: 0, label: 'Free delivery', freeApplied: true }
  if (rules.mode === 'flat') return { fee: rules.fee ?? 0, label: 'Delivery', freeApplied: false }
  const where = `${input.town ?? ''} ${input.address ?? ''}`.toLowerCase()
  const zones = rules.zones ?? []
  const hit = zones.find((zone) => zone.areas.some((area) => area && where.includes(area)))
  if (hit) return { fee: hit.fee, label: `Delivery to ${hit.label}`, freeApplied: false, zone: hit.id }
  const fallback = rules.otherFee ?? Math.max(0, ...zones.map((zone) => zone.fee))
  return { fee: fallback, label: 'Delivery', freeApplied: false }
}

/** A short plain sentence a store can show: "GH₵ 30 delivery, free over GH₵ 300". */
export function describeDeliveryRules(rules: DeliveryRules | null | undefined): string {
  if (!rules) return ''
  const money = (value: number) => `GH₵ ${value % 1 ? value.toFixed(2) : value}`
  if (rules.mode === 'pickup') return 'Pickup only'
  if (rules.mode === 'free') return 'Free delivery'
  const free = rules.freeOver !== undefined ? `, free over ${money(rules.freeOver)}` : ''
  if (rules.mode === 'flat') return `${money(rules.fee ?? 0)} delivery${free}`
  const parts = (rules.zones ?? []).map((zone) => `${zone.label} ${money(zone.fee)}`)
  if (rules.otherFee !== undefined) parts.push(`elsewhere ${money(rules.otherFee)}`)
  return `Delivery: ${parts.join(', ')}${free}`
}

/**
 * The delivery answer out of a merchant's messages. Messages are newest first so a later change ("make delivery
 * GH₵ 40") beats an earlier answer. Only text that talks about delivery is read, and the question half of a
 * "question? answer" line is dropped so the planner's own example prices are never mistaken for the merchant's.
 */
export function deliveryRulesFromMessages(messagesNewestFirst: string[]): DeliveryRules | null {
  for (const message of messagesNewestFirst) {
    const lines = message.split(/\n/).map((line) => line.replace(/^\s*[-*•]\s*/, '').trim()).filter(Boolean)
    const answers = lines
      .map((line) => {
        const stripped = line.replace(/\(e\.g\.[^)]*\)/gi, ' ')
        const question = stripped.lastIndexOf('?')
        const answer = question >= 0 ? stripped.slice(question + 1).trim() : stripped
        const asked = question >= 0 ? stripped.slice(0, question + 1) : ''
        return { asked, answer }
      })
      .filter(({ asked, answer }) => answer && (/deliver|shipping|delivery fee/i.test(asked) || (!asked && /\b(?:deliver\w*|shipping)\b/i.test(answer))))
    if (!answers.length) continue
    const parsed = parseDeliveryRules(answers.map((entry) => entry.answer).join('. '))
    if (parsed) return parsed
  }
  return null
}

/** Turns whatever the dashboard sends into a valid merchant-owned rule set, or null when it is not usable. */
export function sanitizeDeliveryRules(input: unknown): DeliveryRules | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const mode = raw.mode
  if (mode !== 'free' && mode !== 'flat' && mode !== 'zones' && mode !== 'pickup') return null
  const out: DeliveryRules = { mode, currency: 'GHS', source: 'merchant', updatedAt: new Date().toISOString() }
  const money = (value: unknown) => (value === '' || value === null || value === undefined ? undefined : clean(Number(value)))
  if (mode === 'flat') {
    const fee = money(raw.fee)
    if (fee === undefined) return null
    out.fee = fee
  }
  if (mode === 'flat' || mode === 'zones') {
    const freeOver = money(raw.freeOver)
    if (freeOver !== undefined && freeOver > 0) out.freeOver = freeOver
  }
  if (mode === 'zones') {
    const zones = (Array.isArray(raw.zones) ? raw.zones : []).slice(0, 30).flatMap((zone): DeliveryZone[] => {
      const z = (zone ?? {}) as Record<string, unknown>
      const label = String(z.label ?? '').trim().slice(0, 60)
      const fee = money(z.fee)
      if (!label || fee === undefined) return []
      const areas = (Array.isArray(z.areas) ? z.areas : String(z.areas ?? label).split(','))
        .map((area) => String(area).trim().toLowerCase()).filter(Boolean).slice(0, 30)
      return [{ id: slug(label), label, fee, areas: areas.length ? areas : [label.toLowerCase()] }]
    })
    if (!zones.length) return null
    out.zones = zones
    const otherFee = money(raw.otherFee)
    if (otherFee !== undefined) out.otherFee = otherFee
  }
  return out
}
