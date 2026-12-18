import type { PlannerQuestion } from './business-planner.agent'

/** Who is asking and where: the signup answers that shape which questions are worth asking. */
export interface MerchantPlanContext {
  name?: string
  storeName?: string
  businessName?: string
  businessType?: string
  whatYouSell?: string
  city?: string
  country?: string
  region?: string
}

const NOT_COMMERCE = /\b(portfolio|resume|cv|game|calculator|to-?do|blog|documentation|docs site|dashboard for|landing page for (an? )?(event|conference|wedding)|chat ?bot|converter|timer)\b/i

export const isCommercePrompt = (prompt: string) => !NOT_COMMERCE.test(prompt)

/** A request with too little in it to build well from: "create me an app for my business". */
export function isVaguePrompt(prompt: string): boolean {
  const words = prompt.trim().split(/\s+/).filter(Boolean)
  if (words.length <= 6) return true
  const concrete = /\b(sell|shop|store|bakery|salon|fashion|beauty|food|restaurant|menu|jewel|phone|shoe|cloth|print|book|furniture|coffee|cake|catering|photograph|repair|clinic|course)/i
  return words.length <= 12 && !concrete.test(prompt)
}

export function whereLine(ctx: MerchantPlanContext): string {
  return [ctx.city, ctx.country, ctx.region].filter(Boolean).join(', ')
}

/** The block the planner model reads about this merchant. Only signup facts the merchant gave us. */
export function contextBlock(ctx: MerchantPlanContext | null | undefined): string {
  if (!ctx) return ''
  const lines: string[] = []
  const where = whereLine(ctx)
  if (where) lines.push(`Located in: ${where}`)
  if (ctx.businessType) lines.push(`Business type: ${ctx.businessType}`)
  if (ctx.whatYouSell) lines.push(`What they sell: ${ctx.whatYouSell.slice(0, 200)}`)
  const name = ctx.storeName || ctx.businessName
  if (name) lines.push(`Business name: ${name}`)
  return lines.length ? `Merchant profile (from signup):\n${lines.join('\n')}` : ''
}

const isGhana = (country?: string) => /^\s*(gh|ghana)\s*$/i.test(country ?? '')

/** The way customers will pay, stated plainly. In Ghana that is Moolre; Stripe and PayPal are never offered. */
export function paymentsQuestion(ctx: MerchantPlanContext | null | undefined): PlannerQuestion {
  if (isGhana(ctx?.country) || !ctx?.country) {
    return {
      id: 'payments',
      question: 'Customers will pay through Seltra Payments, powered by Moolre: mobile money and cards in Ghana cedis. Seltra keeps 2% of each order. How should checkout work?',
      why: 'Payments are wired into every Seltra store, so you can take real orders the day you publish.',
      options: ['Mobile money and cards (recommended)', 'Mobile money only', 'Also allow pay on delivery'],
    }
  }
  return {
    id: 'payments',
    question: `Seltra Payments, powered by Moolre, is live in Ghana and is being rolled out to ${ctx.country}. Seltra keeps 2% of each order it processes. How should customers pay for now?`,
    why: 'Your store is built with checkout from the start, so payments switch on as soon as they reach you.',
    options: ['Pay on delivery or pickup for now', 'Bank or mobile money transfer, confirmed by me', 'Tell me when card payments arrive'],
  }
}

/** Questions that name a payment provider the merchant cannot use here are dropped; ours replaces them. */
const FOREIGN_PAYMENT_QUESTION = /\b(stripe|paypal|square|braintree|razorpay|flutterwave|paystack|which payment (provider|gateway|processor)|payment (provider|gateway|processor))\b/i

const PAYMENT_TOPIC = /\bpayments?\b|\bhow (will|do|would|should)\b[^?]*\bpay\b|\bpay(ing)? (for|with|by|through)\b|\bmobile money\b/i

export function withRegionalQuestions(questions: PlannerQuestion[], prompt: string, ctx: MerchantPlanContext | null | undefined): PlannerQuestion[] {
  // Any question about how customers pay is replaced by the one Seltra asks itself, so the merchant is never asked twice.
  const kept = questions.filter((q) => !/^pay/i.test(q.id) && !PAYMENT_TOPIC.test(q.question) && !FOREIGN_PAYMENT_QUESTION.test(`${q.question} ${(q.options ?? []).join(' ')}`))
  if (!isCommercePrompt(prompt)) return kept.slice(0, 4)
  return [...kept.slice(0, 3), paymentsQuestion(ctx)]
}

/** A short, specific brief the build agent gets next to the merchant's own words, so a thin prompt still builds a good store. */
export function planningRules(ctx: MerchantPlanContext | null | undefined, prompt: string): string {
  const lines = [
    'Regional context rules:',
    '- Use the merchant profile above. Ask about this merchant\'s own market (their city, how their customers find and pay them, delivery in their area), not about generic business basics.',
    '- Never ask which payment provider to use. Seltra wires in payments itself (Moolre in Ghana); a separate payment question is added for you.',
    '- Never suggest Stripe, PayPal, Square or any other provider. Prices are in the local currency.',
  ]
  if (isVaguePrompt(prompt)) {
    lines.push(
      '- The prompt is short or vague. Fill the gaps yourself from the merchant profile instead of asking about things the profile already tells you. Write "enhancedBrief": 3-6 sentences that turn the request into a specific brief (what is sold, to whom, in which place, the look and the key pages), using only facts from the prompt and the profile, and marking guesses as assumptions.',
    )
  }
  return lines.join('\n')
}
