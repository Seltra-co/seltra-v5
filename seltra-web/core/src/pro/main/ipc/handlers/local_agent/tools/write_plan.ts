import { z } from "zod";
import log from "electron-log";
import { ToolDefinition, AgentContext, escapeXmlAttr } from "./types";
import { broadcastToRegisteredWindows } from "@/ipc/utils/window_broadcast";
import {
  savePlanToDisk,
  readPlanFromDisk,
} from "@/ipc/handlers/planPersistence";
import { rememberPlanDraft } from "@/ipc/services/plan_handoff_service";
import { planProblems } from "./merchant_language";

const logger = log.scope("write_plan");

const writePlanSchema = z.object({
  title: z.string().describe("Title of the implementation plan"),
  summary: z
    .string()
    .describe("Brief summary (1-2 sentences) of what will be built"),
  plan: z
    .string()
    .describe(
      "The plan in markdown, written for the merchant in plain words. Sections: overview, what customers see, products and prices, payment and delivery, to confirm, how we will check it. No file names, code, components, libraries or how the app is built.",
    ),
});

const DESCRIPTION = `
Present an implementation plan to the user in the preview panel.

The plan should include, in this order:
- **Overview**: what the store or app is and who it is for, in two or three sentences
- **What customers see**: each page and what a customer can do there, in the order they meet them
- **Products and prices**: the lineup with prices in the merchant's currency (mark any you made up)
- **Payment and delivery**: checkout through Seltra Payments (real Mobile Money and cards), delivery or pickup and its fees
- **To confirm**: every value you made up (prices, fees, phone numbers, addresses, policies) for the merchant to check
- **How we will check it**: the customer journeys that will be tried before it is handed over

The merchant reads this plan. Write it in plain words about their store: no file names, folders, components, libraries, code or how the app is built. The builder decides those itself.

Format the plan in markdown with headers and bullet points.

After presenting the plan, the user can:
- Accept the plan (use exit_plan tool to proceed to implementation)
- Request changes (update the plan based on their feedback)

Example:
{
  "title": "Customer accounts",
  "summary": "Customers can sign up, sign in and see their past orders.",
  "plan": "## Overview\\n\\nCustomers create an account to keep their orders...\\n\\n## What customers see\\n\\n- A sign-in page with email and password...\\n\\n## To confirm\\n\\n- ...\\n\\n## How we will check it\\n\\n- Sign up, sign out and sign back in..."
}
`;

export const writePlanTool: ToolDefinition<z.infer<typeof writePlanSchema>> = {
  name: "write_plan",
  description: DESCRIPTION,
  inputSchema: writePlanSchema,
  defaultConsent: "always",
  modifiesState: true,

  getConsentPreview: (args) => `Plan: ${args.title}`,

  buildXml: (args, isComplete) => {
    if (!args.title) return undefined;

    const title = escapeXmlAttr(args.title);
    const summary = args.summary ? escapeXmlAttr(args.summary) : "";

    return `<dyad-write-plan title="${title}" summary="${summary}" complete="${isComplete}"></dyad-write-plan>`;
  },

  execute: async (args, ctx: AgentContext) => {
    // The merchant sees this plan; one that offers a fake payment or talks about code is sent back to be rewritten.
    const problems = planProblems(args);
    if (problems.length) {
      logger.log(`Plan sent back for rewriting: ${problems.length} problem(s)`);
      throw new Error(`The plan was not shown to the merchant. Rewrite it and call write_plan again. ${problems.join(" ")}`);
    }
    logger.log(`Writing plan: ${args.title}`);
    // Publish only the durable representation. The plan-file parser normalizes
    // outer whitespace, so broadcasting raw model text would create a version
    // that cannot pass exact-version acceptance after a reload.
    await savePlanToDisk({
      appPath: ctx.appPath,
      chatId: ctx.chatId,
      title: args.title,
      summary: args.summary,
      content: args.plan,
      status: "draft",
    });
    const plan = await readPlanFromDisk({
      appPath: ctx.appPath,
      chatId: ctx.chatId,
    });
    rememberPlanDraft(ctx.chatId, plan);
    broadcastToRegisteredWindows(ctx.event.sender, "plan:update", {
      chatId: ctx.chatId,
      title: plan.title,
      summary: plan.summary,
      plan: plan.content,
    });

    return `Implementation plan "${args.title}" has been presented to the user. They can review it in the preview panel and either accept it or request changes.`;
  },
};
