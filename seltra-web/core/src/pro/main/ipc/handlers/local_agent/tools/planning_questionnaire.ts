import { z } from "zod";
import { describesAppStructure, offersSimulatedPayment, SELTRA_PAYMENTS_NOTE } from "./merchant_language";
import crypto from "node:crypto";
import log from "electron-log";
import { ToolDefinition, AgentContext } from "./types";
import { userInputRegistry } from "@/user_input/main";
import { persistQuestionnaire } from "@/user_input/questionnaire_journal";
import {
  escapeXmlAttr,
  escapeXmlContent,
} from "../../../../../../../shared/xmlEscape";
import { isRebuildingFigmaDesign } from "@/ipc/utils/figma_assets";
import { currentProjectState, writeProjectState } from "@/ipc/utils/project_context";

const logger = log.scope("planning_questionnaire");

export const COMPLETED_PLANNING_QUESTIONNAIRE_RESULT_PREFIX =
  "User responses:\n\n";

const QuestionSchema = z
  .object({
    id: z
      .string()
      .optional()
      .describe(
        "Unique identifier for this question (auto-generated if omitted)",
      ),
    question: z.string().describe("The question text to display to the user"),
    type: z
      .enum(["text", "radio", "checkbox"])
      .describe(
        "text for free-form input, radio for single choice, checkbox for multiple choice",
      ),
    options: z
      .array(z.string())
      .min(1)
      .max(3)
      .optional()
      .describe(
        "Options for radio/checkbox questions. Keep to max 3 — users can always provide a custom answer via the free-form text input. Omit for text questions.",
      ),
    required: z
      .boolean()
      .optional()
      .describe("Whether this question requires an answer (defaults to true)"),
    placeholder: z
      .string()
      .optional()
      .describe("Placeholder text for text inputs"),
  })
  .refine((q) => q.type === "text" || (q.options && q.options.length >= 1), {
    message: "options are required for radio and checkbox questions",
    path: ["options"],
  });

const planningQuestionnaireSchema = z.object({
  questions: z
    .array(QuestionSchema)
    .min(1, "questions array must not be empty")
    .max(5, "questions array must have at most 5 questions")
    .describe("A non-empty array of 1-5 questions to present to the user"),
});

const DESCRIPTION = `Present a structured questionnaire to gather requirements from the user. The tool displays questions in the UI and waits for the user's responses, returning them as the tool result.

<when_to_use>
Use this tool when:
- Blueprint mode is enabled for a new app; in that case this tool is mandatory even when the request is concrete
- The request is vague or open-ended
- There are multiple reasonable interpretations
Skip only when blueprint mode is not enabled and the request is a specific, concrete change.
</when_to_use>

<never_ask>
Seltra is the platform. Every site is a React app that Seltra builds and hosts. Never ask which payment provider to use or offer Stripe, PayPal or similar: Seltra wires in payments itself (Moolre, with mobile money and cards, in Ghana). Never ask about platforms (WordPress, Shopify, Wix...), CMSs, frameworks (React, Vue, plain HTML...), hosting or deployment. Every site works on phones, tablets and desktops, so never ask which devices or screen sizes to support. Ask only about the business, content, look and features.
</never_ask>

<input_schema>
The tool accepts ONLY a "questions" array.

Each question object has these fields:
- "question" (string, REQUIRED): The question text shown to the user
- "type" (string, REQUIRED): One of "text", "radio", or "checkbox"
- "options" (string array, REQUIRED for radio/checkbox, OMIT for text): 1-3 predefined choices
- "id" (string, optional): Unique identifier, auto-generated if omitted
- "required" (boolean, optional): Defaults to true
- "placeholder" (string, optional): Placeholder for text inputs
</input_schema>

<correct_example>
Reasoning: The user asked to "build me a todo app". I need to clarify the look and feel and key product features. I'll use radio for single-choice and checkbox for multi-choice.

{
  "questions": [
    {
      "type": "radio",
      "question": "What visual style do you prefer?",
      "options": ["Minimal & clean", "Colorful & playful", "Dark & modern"]
    },
    {
      "type": "checkbox",
      "question": "Which features do you want?",
      "options": ["Due dates", "Categories/tags", "Priority levels"]
    }
  ]
}
</correct_example>

<incorrect_examples>
WRONG — Empty questions array:
{ "questions": [] }

WRONG — options on text type:
{ "type": "text", "question": "...", "options": ["a"] }

WRONG — Empty options array:
{ "type": "radio", "question": "...", "options": [] }

WRONG — Missing options for radio:
{ "type": "radio", "question": "..." }

WRONG — Asking which platform, framework or host to use (Seltra always builds and hosts a React app):
{ "type": "radio", "question": "Which platform do you want to use for this site?", "options": ["WordPress", "Shopify", "Custom HTML"] }

WRONG — More than 5 questions or more than 3 options

WRONG — Array with empty object (missing required "question" and "type" fields):
{ "questions": [{}] }
</incorrect_examples>`;

// Seltra is the platform: every app is a React app that Seltra builds and hosts. A question that asks the
// merchant to pick a platform, CMS, framework or host is never shown, whatever the model wrote.
const TECH_NAMES =
  /\b(word\s?press|shopify|woo\s?commerce|wix|squarespace|webflow|magento|bigcommerce|framer|react|vue|angular|svelte|next\.?js|nuxt|gatsby|html\s*\/\s*css|vanilla\s+js|php|laravel|django|rails|firebase|supabase|vercel|netlify|cloudflare|heroku)\b/i;
const TECH_QUESTION =
  /\b(tech(nology)?\s+stack|framework|cms|content management|hosting|host (it|this|the site)|deploy(ment)? (target|option|platform)|which platform|what platform|platform (do|should|would) you|built (with|on)|build (it|this) (with|on))\b/i;

// Every Seltra site is responsive: "which devices?" has one right answer, and "desktop only" is never it.
const DEVICE_QUESTION = /\b(which|what)\b[^?]*\b(devices?|screen sizes?)\b|\bresponsive|\bbreakpoint|\bmobile[- ]first\b/i;
const DEVICE_ONLY_OPTION = /\b(desktop|mobile|tablet|phone)s?[- ]only\b/i;

// Seltra wires payments into every store itself (Moolre in Ghana), so a question that asks the merchant to pick a payment
// provider, or that offers Stripe, PayPal and the like, is never shown. The planner adds its own payment question.
const PAYMENT_PROVIDER =
  /\b(stripe|paypal|square|braintree|razorpay|flutterwave|paystack|which payment (provider|gateway|processor)|payment (provider|gateway|processor))\b/i;

export function isStackQuestion(question: { question: string; options?: string[] }): boolean {
  if (PAYMENT_PROVIDER.test(question.question) || (question.options ?? []).some((option) => PAYMENT_PROVIDER.test(option))) return true;
  if (TECH_QUESTION.test(question.question) || DEVICE_QUESTION.test(question.question)) return true;
  if ((question.options ?? []).some((option) => DEVICE_ONLY_OPTION.test(option))) return true;
  return (question.options ?? []).some((option) => TECH_NAMES.test(option));
}

const MAX_QUESTIONS_PER_ROUND = 3;

function questionText(question: { question: string; options?: string[] }): string {
  return [question.question, ...(question.options ?? [])].join("\n");
}

export function isUnfitForMerchant(question: { question: string; options?: string[] }): boolean {
  const text = questionText(question);
  return offersSimulatedPayment(text) || describesAppStructure(text);
}

export const STACK_QUESTION_NOTE =
  "Seltra is the platform: it always builds a React app and hosts it, so never ask the user about platforms, CMSs, frameworks, hosting, deployment or which devices to support (every site works on all of them). Those questions were removed.";

export const planningQuestionnaireTool: ToolDefinition<
  z.infer<typeof planningQuestionnaireSchema>
> = {
  name: "planning_questionnaire",
  description: DESCRIPTION,
  inputSchema: planningQuestionnaireSchema,
  defaultConsent: "always",
  modifiesState: true,

  getConsentPreview: (args) =>
    `Questionnaire (${args.questions.length} questions)`,

  execute: async (args, ctx: AgentContext) => {
    if (isRebuildingFigmaDesign(ctx.appPath))
      return "The imported Figma design is the specification, so no questions are shown to the user. Build exactly what the design shows, keep its wording as written, and make buttons and links behave sensibly without adding pages.";
    const removed = args.questions.filter(isStackQuestion);
    if (removed.length) logger.log(`Removed ${removed.length} platform/stack question(s) from the questionnaire`);
    const merchantSafe = args.questions.filter((question) => !isStackQuestion(question));
    // A question offering a pretend checkout or talking about the app's insides never reaches the merchant.
    const unsafe = merchantSafe.filter(isUnfitForMerchant);
    if (unsafe.length) logger.log(`Removed ${unsafe.length} question(s) offering a simulated payment or describing the app's structure`);
    const fit = merchantSafe.filter((question) => !isUnfitForMerchant(question));
    // At most three questions a round: the rest wait for the next round or become stated defaults in the plan.
    const kept = fit.slice(0, MAX_QUESTIONS_PER_ROUND);
    const notes = [
      ...(removed.length ? [STACK_QUESTION_NOTE] : []),
      ...(unsafe.some((question) => offersSimulatedPayment(questionText(question))) ? [SELTRA_PAYMENTS_NOTE] : []),
      ...(fit.length > kept.length ? [`Only ${MAX_QUESTIONS_PER_ROUND} questions are asked a round; choose sensible defaults for the rest and state them in the plan.`] : []),
    ];
    if (kept.length === 0)
      return `${notes.join(" ") || STACK_QUESTION_NOTE} Nothing else needed asking: continue with the next step using your own best choices.`;
    // Auto-generate missing IDs
    const questions = kept.map((q) => ({
      ...q,
      id: q.id || `q_${crypto.randomUUID().slice(0, 8)}`,
    }));

    const requestId = crypto.randomUUID();
    if (ctx.persistQuestionnaireRecovery)
      await persistQuestionnaire({
        requestId,
        chatId: ctx.chatId,
        questions,
        outcome: "pending",
      });
    ctx.onXmlComplete(
      `<dyad-status title="Questionnaire requested" state="finished">${escapeXmlContent(questions.map((q) => q.question).join("\n"))}</dyad-status>`,
    );
    userInputRegistry.request(
      {
        kind: "questionnaire",
        requiresRecovery: ctx.persistQuestionnaireRecovery === true,
        chatId: ctx.chatId,
        questions,
        classifier: "none",
      },
      requestId,
    );

    logger.log(
      `Presenting questionnaire (${questions.length} questions), requestId: ${requestId}`,
    );

    const result = await userInputRegistry.park(requestId, ctx.abortSignal);
    const answers = result?.kind === "questionnaire" ? result.answers : null;

    if (!answers) {
      ctx.onXmlComplete(
        `<dyad-status title="Questionnaire closed" state="warning">${ctx.abortSignal?.aborted ? "Cancelled. No answers were submitted." : "Dismissed or interrupted. No answers were submitted."}</dyad-status>`,
      );
      return "The user dismissed the questionnaire without answering. Ask them how they'd like to proceed, or try asking questions in regular chat text.";
    }

    ctx.appBlueprintQuestionnaireCompleted = true;

    // Remember what the user chose, so later turns and sessions do not ask again.
    if (ctx.appPath) {
      const at = new Date().toISOString();
      const decisions = questions
        .filter((q) => answers[q.id])
        .map((q) => ({ question: q.question, answer: String(answers[q.id]).slice(0, 200), at, source: "questionnaire" as const }));
      await currentProjectState(ctx.appPath, { decisions })
        .then((state) => writeProjectState(ctx.appPath, state))
        .catch((err: unknown) => logger.warn("Could not record questionnaire decisions:", err));
    }

    const formattedAnswers = questions
      .map((q) => {
        const answer = answers[q.id] || "(no answer)";
        return `**${q.question}**\n${answer}`;
      })
      .join("\n\n");

    // Build XML with questions and answers for the chat UI
    const qaEntries = questions
      .map((q) => {
        const answer = answers[q.id] || "(no answer)";
        return `<qa question="${escapeXmlAttr(q.question)}" type="${escapeXmlAttr(q.type)}">${escapeXmlContent(answer)}</qa>`;
      })
      .join("\n");

    ctx.onXmlComplete(
      `<dyad-questionnaire count="${questions.length}">\n${qaEntries}\n</dyad-questionnaire>`,
    );

    return `${COMPLETED_PLANNING_QUESTIONNAIRE_RESULT_PREFIX}${formattedAnswers}${notes.length ? `\n\n${notes.join(" ")}` : ""}`;
  },
};
