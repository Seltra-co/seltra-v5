/**
 * Merchants do not always pick the right mode: some ask a question in Build, some type "make me a shop" in Chat.
 * This decides what a message is, so a question never starts a store and a clear build request is never answered
 * with words only. When it is not obvious it returns null and the chosen mode stays.
 */
export type Intent = 'question' | 'build'
export type BuilderMode = 'build' | 'plan' | 'chat'

const MAX_QUESTION_LENGTH = 220

const BUILD_REQUEST = [
  /^(please |pls )?(build|create|make|design|generate|develop|launch|set up|setup|spin up|put together)\b/,
  /\b(can|could|would|will) you (please |pls )?(build|create|make|design|generate|develop|set up|add|change|update|fix|write|redesign|remove|delete)\b/,
  /\b(build|create|make|design|generate|develop) (me |us )?(a|an|my|our|the|this)\b/,
  /^(i|we) (want|need|would like|d like|wanna|am looking) (you )?(to )?(build|create|make|have|get|sell|start|open|launch)\b/,
  /^(i|we) (want|need) (a|an|my) .*\b(store|shop|website|site|app|page|platform|marketplace)\b/,
  /^(add|change|update|replace|remove|delete|fix|rename|move|make it|turn|swap|set) /,
]

const QUESTION_START = /^(how|what|whats|why|when|where|who|which|does|do|is|are|can|could|should|would|will|explain|tell me|describe|difference|compare|any idea|is there)\b/

/** "show my orders", "check who buys from me": looking something up in their own business is a question, not a build. */
const COMMERCE_LOOKUP = [
  /^(show|list|check|see|view|give|tell|find|display)( me)?\b.*\b(my|our|the)\b.*\b(orders?|products?|customers?|buyers?|sales|revenue|prices?|stock|inventory|income|earnings)\b/,
  /^(check|see|find|show|tell)( me)? (out )?who (buys|bought|orders|ordered|shops)\b/,
]

/** "send an invoice to…", "message all my customers…": things Seltra does for the merchant's business, never a store build. */
const COMMERCE_ACTION = [
  /^(please |pls |can you |could you |kindly )?(send|create|make|issue|raise|email)\b.*\binvoice\b/,
  /^(please |pls |can you |could you |kindly )?(message|email|e-mail|sms|text|notify|whatsapp|tell)\b.*\b(all\b.*)?(my\s+)?(customers?|buyers?|clients?|shoppers?|subscribers?)\b/,
]

function clean(text: string) {
  return text.trim().toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ')
}

export function classifyIntent(text: string): Intent | null {
  const said = clean(text)
  if (!said || said.length > 600 || said.includes('\n\n')) return null
  if (COMMERCE_ACTION.some((pattern) => pattern.test(said))) return 'question'
  const build = BUILD_REQUEST.some((pattern) => pattern.test(said))
  if (build) return 'build'
  const asking = said.endsWith('?') || QUESTION_START.test(said) || COMMERCE_LOOKUP.some((pattern) => pattern.test(said))
  if (asking && said.length <= MAX_QUESTION_LENGTH) return 'question'
  return null
}

/**
 * The mode a message is really sent in. Attachments and design imports are always a build, so they never reroute.
 * A question in Build or Plan is answered as a chat. A clear build request in Chat is built, so it is not answered
 * with advice only. Plan stays a plan for anything that is not a plain question.
 */
export function routeMode(text: string, chosen: BuilderMode, hasAttachments = false): BuilderMode {
  if (hasAttachments) return chosen
  const intent = classifyIntent(text)
  if (intent === 'question' && chosen !== 'chat') return 'chat'
  if (intent === 'build' && chosen === 'chat') return 'build'
  return chosen
}
