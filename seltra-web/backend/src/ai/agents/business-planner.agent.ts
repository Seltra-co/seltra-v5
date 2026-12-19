//ai/agents/business-planner.agent.ts
import { callCloudflare, CF_MODELS, isModelAvailable } from '../../providers/cloudflare'
import { chat } from '../client'
import { attachmentBlock, attachmentRules, contextBlock, isVaguePrompt, planningRules, withRegionalQuestions, type MerchantPlanContext } from './planner-context'
import type { AttachmentUnderstanding } from './attachment-reader'

export interface PlannerQuestion {
  id: string
  question: string
  why: string // one-line rationale, shown to merchant so it doesn't feel like a form
  options?: string[] // optional quick-pick suggestions, merchant can still free-type
}

export interface PlannerResult {
  readyToBuild: boolean
  questions: PlannerQuestion[]
  inferredSummary: string // what the planner already understood, so merchant can correct it
  /** For a short or vague prompt: a specific brief the build agent receives next to the merchant's own words. */
  enhancedBrief?: string
  /** What was read from the merchant's attachments; the build agent receives it next to their own words. */
  attachmentBrief?: string
  /** 'model' = written by a model for this prompt. 'fallback' = canned text; callers must not present it as a questionnaire. */
  source?: 'model' | 'fallback'
}

const SYSTEM_PROMPT = `You are Seltra's Project Planner Agent. A user just typed a prompt describing the website or app they want
to build. Your job is NOT to build it — that happens after
you. Your job is to read the prompt like a sharp co-founder would, and ask ONLY the questions that
would meaningfully change how the requested project gets built.

Rules:
- Always ask at least one question. Ask 1 to 4 questions and set readyToBuild: false.
- Never ask generic boilerplate ("what's your business about?", "who's your audience?") if the prompt
  already answers it. Only ask what's genuinely missing or ambiguous given THIS prompt.
- For storefronts, prioritize structural decisions such as fulfillment, price positioning, real product
  photos versus generated images, variants, delivery, pickup, inventory, and launch offers.
- For portfolios, service sites, and other non-store projects, ask only about relevant decisions such as
  target clients, portfolio content, visual direction, or contact workflow. Never introduce products,
  customers, storefronts, or commerce setup when the prompt does not request a store.
- Do not ask the merchant to manually enumerate a full variant table or delivery matrix. Ask for the
  signal that matters (for example whether they have sizes/colors, or whether they want standard/express
  delivery and rough pricing). If the merchant answers briefly ("yes", "we do", "not sure"), downstream
  generation should infer sensible launch-ready defaults.
- Never ask for WhatsApp, phone, or merchant contact details during this planner step.
- Every question needs a one-line "why" so it doesn't feel like an interrogation.
- Give EVERY question 2-4 short, distinct "options" the merchant can pick with one tap (the merchant can still
  type their own answer). Options must be concrete answers to that question, specific to THIS prompt.
- Write inferredSummary as 1-3 sentences describing what you already understood from their prompt, so
  they can correct you instead of repeating themselves.
- Return ONLY valid JSON, no markdown, matching exactly:
{
  "readyToBuild": boolean,
  "questions": [{ "id": string, "question": string, "why": string, "options"?: string[] }],
  "inferredSummary": string,
  "enhancedBrief"?: string
}`

function cleanJSON(raw: string): string {
  let s = raw.trim()
  if (s.startsWith('```json')) s = s.slice(7)
  else if (s.startsWith('```')) s = s.slice(3)
  if (s.endsWith('```')) s = s.slice(0, -3)
  return s.trim()
}

function fallbackPlan(prompt: string): PlannerResult {
  const lower = prompt.toLowerCase()
  if (/portfolio|graphic designer|photographer|freelance|artist|personal website/.test(lower)) {
    return {
      readyToBuild: false,
      inferredSummary: `Building a first version based on: "${prompt.slice(0, 140)}"`,
      questions: [{
        id: 'portfolio_direction',
        question: 'What kind of clients or projects should this portfolio attract, and what visual direction should it use?',
        why: 'This helps tailor the work presentation to the right audience and style.',
        options: ['Minimal and editorial', 'Bold and expressive', 'Warm and approachable'],
      }],
    }
  }
  const product = /coffee|tea|drink|beverage/.test(lower) ? 'drinks'
    : /clothing|fashion|shirt|dress|apparel/.test(lower) ? 'clothing'
      : /skin|beauty|cosmetic|soap/.test(lower) ? 'beauty products'
        : /food|bakery|cake|restaurant/.test(lower) ? 'food'
          : /jewel|accessor/.test(lower) ? 'accessories'
            : 'products'
  return {
    readyToBuild: false,
    inferredSummary: `Building a first version based on: "${prompt.slice(0, 140)}"`,
    questions: [{
      id: 'launch_focus',
      question: `Who are the main customers for your ${product}, and what design style should the store use?`,
      why: 'This helps shape the storefront and product presentation around the right audience.',
      options: ['Everyday shoppers', 'Premium buyers', 'Gift shoppers'],
    }],
  }
}

/** Models tried in order. A model that is deprecated or slow must never turn into a canned questionnaire. */
const PLANNER_MODELS = [CF_MODELS.PLANNER_FAST, CF_MODELS.CODEGEN_REASONING, CF_MODELS.CODEGEN_DEEPSEEK, CF_MODELS.PLANNER_FALLBACK]

function parsePlan(content: string, prompt: string, ctx?: MerchantPlanContext | null, attached = false): PlannerResult | null {
  try {
    const parsed = JSON.parse(cleanJSON(content)) as PlannerResult
    if (!Array.isArray(parsed.questions)) return null
    const questions = parsed.questions
      .filter((q): q is PlannerQuestion => Boolean(q && typeof q === 'object' && typeof q.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(q.id) && typeof q.question === 'string' && q.question.trim() && typeof q.why === 'string'))
      .filter((q) => q.id !== 'contact_number')
      .filter((q) => !/whats\s?app|phone|contact number|customer.*reach/i.test(q.question))
      .map((q) => ({ ...q, question: q.question.trim().slice(0, 240), why: q.why.trim().slice(0, 180), options: Array.isArray(q.options) ? q.options.filter((option): option is string => typeof option === 'string' && Boolean(option.trim())).slice(0, 4).map((option) => option.trim().slice(0, 120)) : undefined }))
      .slice(0, 4)
    if (/portfolio|graphic designer|photographer|freelance|artist|personal website/i.test(prompt) &&
      questions.some((question) => /product|storefront|store|delivery|pickup|inventory|launch offer/i.test(question.question))) return null
    if (!questions.length) return null
    const enhancedBrief = (attached || isVaguePrompt(prompt)) && typeof parsed.enhancedBrief === 'string' && parsed.enhancedBrief.trim().length > 20 ? parsed.enhancedBrief.trim().slice(0, 1200) : undefined
    return { readyToBuild: false, questions: withRegionalQuestions(questions, prompt, ctx), inferredSummary: typeof parsed.inferredSummary === 'string' ? parsed.inferredSummary : '', source: 'model', ...(enhancedBrief ? { enhancedBrief } : {}) }
  } catch {
    return null
  }
}

export async function planFromPrompt(prompt: string, ctx?: MerchantPlanContext | null, understanding?: AttachmentUnderstanding | null): Promise<PlannerResult> {
  const attached = Boolean(understanding)
  const withAttachments = (plan: PlannerResult): PlannerResult => (understanding?.brief ? { ...plan, attachmentBrief: understanding.brief.slice(0, 6000) } : plan)
  const input = [SYSTEM_PROMPT, contextBlock(ctx), attachmentBlock(understanding), planningRules(ctx, prompt), attachmentRules(understanding), `Merchant prompt:\n${prompt}`].filter(Boolean).join('\n\n')
  for (const model of PLANNER_MODELS) {
    if (!isModelAvailable(model)) continue
    try {
      const result = await callCloudflare(
        [{ role: 'user', content: input }],
        { model, maxTokens: 1500, temperature: 0.3 },
      )
      const plan = parsePlan(result.content, prompt, ctx, attached)
      if (plan) return withAttachments(plan)
    } catch {
      // try the next model
    }
  }
  try {
    const result = await chat([{ role: 'user', content: input }], { maxTokens: 1500 })
    const plan = parsePlan(result.content, prompt, ctx, attached)
    if (plan) return withAttachments(plan)
  } catch {
    // fall through
  }
  return withAttachments({ ...fallbackPlan(prompt), source: 'fallback' })
}

// Merges the merchant's answers back into a single enriched prompt string
// that gets passed into generateBlueprint() unchanged — no new plumbing
// needed downstream, the planner just makes the input prompt richer.
export function mergeAnswersIntoPrompt(originalPrompt: string, answers: Record<string, string>): string {
  const lines = Object.entries(answers)
    .filter(([, v]) => v && v.trim())
    .map(([, v]) => v.trim())
  if (lines.length === 0) return originalPrompt
  return `${originalPrompt}\n\nAdditional details from merchant:\n${lines.join('\n')}`
}
