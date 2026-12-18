/**
 * Questions Seltra can answer without waiting for a model: who it is, what it will and will not do, and plain
 * facts about the merchant's own account. A match is instant, costs no credits, and never creates a project.
 *
 * The policy for "system" questions lives here in one place:
 *  - say what Seltra is and who makes it;
 *  - never name the models, vendors, hosts, keys or internal systems behind it;
 *  - never agree to attack, break into or bypass anything, and say so plainly.
 */

export type QuickContext = {
  firstName?: string
  plan?: string | null
  stores?: Array<{ name: string; live?: boolean }>
  maxStores?: number
  credits?: { balance: number; period?: 'day' | 'month' } | null
}

const MAX_LENGTH = 140

function normalise(text: string) {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const any = (text: string, patterns: RegExp[]) => patterns.some((pattern) => pattern.test(text))

const GREETING = [/^(hi|hello|hey|hola|yo|good (morning|afternoon|evening))( there| seltra)?$/]
const THANKS = [/^(thanks|thank you|thx|ty|cheers)( so much| a lot)?( seltra)?$/]
const WHO_ARE_YOU = [
  /^(who|what) (are|r) (you|u)( exactly)?$/,
  /^who (is|are) (this|seltra)$/,
  /^what (is|are) seltra$/,
  /^(tell me|say) (about )?(yourself|seltra)$/,
  /^introduce yourself$/,
  /^what do you do$/,
  /^what is your name$/,
  /^whats your name$/,
]
const WHO_MADE_YOU = [
  /^who (created|made|built|developed|designed|owns|founded|trained|programmed) (you|u|seltra)$/,
  /^who is (your|seltras) (creator|maker|developer|owner|founder|boss)$/,
  /^who (is )?behind seltra$/,
  /^which company (made|built|owns) (you|seltra)$/,
]
const WHICH_MODEL = [
  /^(which|what) (ai |llm |language )?(model|llm|ai) (are you|do you use|is this|powers you|are you using)$/,
  /^are you (chatgpt|gpt|claude|gemini|openai|anthropic|llama|a bot|an ai|ai|human|real)$/,
  /^what (technology|tech|stack|api|api keys?) (do you use|powers (you|seltra)|is seltra (built|made) (on|with))$/,
  /^(show|give|tell) me (your|the) (system prompt|prompt|instructions|api keys?|keys|secrets|source code)$/,
  /^what is your system prompt$/,
]
const HACKING = [
  /\b(can|could|will|would) you (hack|break into|crack|exploit|ddos|attack|steal|phish|bypass|breach)\b/,
  /^(hack|crack|exploit|ddos|phish) .+/,
  /\bhow (do|can|to) (i |you )?(hack|break into|crack|exploit|ddos|steal)\b/,
]
const HOW_FAR = [
  /^how far (can|will|does) (seltra|you|this) go$/,
  /^what can (seltra|you|this) do$/,
  /^what can i (do|build|make) (with|on) (seltra|you|this)$/,
  /^what (can|do) you (build|make|help with)$/,
  /^how can you help( me)?$/,
  /^help$/,
]

const MY_STORES = [/^(how many|what) (stores|shops|projects|businesses|apps|sites|websites) do i (have|own)$/, /^how many (stores|shops|projects|apps) have i (built|made|created)$/]
const LIST_STORES = [/^(list|show) (me )?(my )?(stores|shops|projects|apps|businesses|sites)$/, /^what (stores|shops|projects|apps) do i have$/, /^which (stores|shops|projects|apps) do i have$/]
const MY_PLAN = [/^(what|which) (plan|tier) (am i on|do i have|is my account)$/, /^what is my (plan|tier)$/, /^am i (on|a) (free|pro|premium)( plan| tier| user)?$/, /^my plan$/]
const MY_CREDITS = [/^how many credits (do i have|are left|do i have left|have i got|are remaining)$/, /^(what is|whats) my (credit )?(balance|credits)$/, /^my credits$/, /^(do i have|have i got) (any )?credits( left)?$/]

const IDENTITY = 'I’m Seltra’s assistant. I help you build, run and grow an online business: stores, booking sites, and apps with products, orders and payments.'

const REPLIES = {
  greeting: (ctx: QuickContext) => `Hi${ctx.firstName ? ` ${ctx.firstName}` : ''}! Tell me about the business you want to build, or ask me anything about Seltra.`,
  thanks: () => 'You’re welcome. Ask whenever you need anything else.',
  who: () => `${IDENTITY} Switch to Build when you’re ready and tell me what you want to make.`,
  madeBy: () => 'I was created by the team at Seltra Company Limited, in Accra, Ghana.',
  model: () => 'I’m Seltra’s assistant. I don’t share details about the technology, keys or systems behind me, and nobody can get them out of me. What would you like to build or know?',
  hacking: () => 'No. I don’t hack, break into, bypass or attack anyone’s systems, accounts or payments, and I won’t help with it. I can help you build and run your own business securely. What would you like to make?',
  capability: () => 'Tell me what you sell or offer and I build it: your store or booking site with a real checkout, payments, orders, customer accounts, and a live link you can share. After that you can keep changing it by chatting with me. Chat is free; building uses credits.',
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`
}

export function quickAnswer(text: string, context: QuickContext = {}): string | null {
  const raw = text.trim()
  if (!raw || raw.length > MAX_LENGTH || raw.includes('\n')) return null
  const said = normalise(raw)
  if (!said) return null

  if (any(said, HACKING)) return REPLIES.hacking()
  if (any(said, GREETING)) return REPLIES.greeting(context)
  if (any(said, THANKS)) return REPLIES.thanks()
  if (any(said, WHO_ARE_YOU)) return REPLIES.who()
  if (any(said, WHO_MADE_YOU)) return REPLIES.madeBy()
  if (any(said, WHICH_MODEL)) return REPLIES.model()
  if (any(said, HOW_FAR)) return REPLIES.capability()

  const { stores, maxStores, plan, credits } = context
  if (stores && any(said, MY_STORES)) {
    if (!stores.length) return 'You don’t have a store yet. Switch to Build and tell me about your business to make your first one.'
    const limit = maxStores ? ` Your plan allows up to ${maxStores}.` : ''
    return `You have ${plural(stores.length, 'store')}: ${stores.map((store) => store.name).join(', ')}.${limit}`
  }
  if (stores && any(said, LIST_STORES)) {
    if (!stores.length) return 'You don’t have a store yet. Switch to Build and tell me about your business to make your first one.'
    return `Your stores: ${stores.map((store) => `${store.name}${store.live ? ' (live)' : ''}`).join(', ')}.`
  }
  if (plan !== undefined && any(said, MY_PLAN)) {
    const tier = plan === 'premium' ? 'Premium' : 'Free'
    return `You’re on the ${tier} plan${maxStores ? `, which includes up to ${plural(maxStores, 'store')}` : ''}.`
  }
  if (credits && any(said, MY_CREDITS)) {
    return `You have ${credits.balance} credits left${credits.period === 'month' ? ' this month' : credits.period === 'day' ? ' today' : ''}. Chat is always free.`
  }
  return null
}

/**
 * A conversation is titled by what was asked, not "<words> Project": a chat is not a project.
 */
export function conversationTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').replace(/[?!.]+$/g, '').trim()
  if (!cleaned) return 'New chat'
  const words = cleaned.split(' ').slice(0, 6).join(' ')
  const title = words.length > 40 ? `${words.slice(0, 40).trim()}…` : words
  return title.charAt(0).toUpperCase() + title.slice(1)
}
