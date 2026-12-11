import { z } from "zod";
import { ToolDefinition, escapeXmlAttr } from "./types";

import addAuthentication from "@/prompts/guides/add-authentication.md?raw";
import addEmailVerification from "@/prompts/guides/add-email-verification.md?raw";
import addPasswordReset from "@/prompts/guides/add-password-reset.md?raw";
import seltraServices from "@/prompts/guides/seltra-services.md?raw";
import customSupabaseTestFixtures from "@/prompts/guides/custom-supabase-test-fixtures.md?raw";
import { renderGuide } from "@/prompts/guides/render_guide";
import { readSettings } from "@/main/settings";

/**
 * Registry of available guides. To add a new guide, import its .md file
 * with ?raw and add an entry here.
 */
const GUIDES: Record<string, string> = {
  "seltra-services": seltraServices,
  "add-authentication": addAuthentication,
  "add-email-verification": addEmailVerification,
  "add-password-reset": addPasswordReset,
  "custom-supabase-test-fixtures": customSupabaseTestFixtures,
};

/** Names models guess for the commerce guide; all of it lives in seltra-services. */
const COMMERCE_ALIAS = /^(add-)?(payments?|checkout|seltra-payments|moolre|commerce|store|storefront|products?|orders?|cart|customers?|bookings?|seltra)$/;

export function resolveGuideName(raw: string): string | undefined {
  const name = String(raw ?? "").trim().toLowerCase().replace(/\.md$/, "").replace(/[\s_]+/g, "-");
  if (GUIDES[name]) return name;
  if (COMMERCE_ALIAS.test(name)) return "seltra-services";
  return undefined;
}

const readGuideSchema = z.object({
  guide: z
    .string()
    .describe(
      "Name of the guide to read (e.g. 'add-authentication', 'add-email-verification', 'add-password-reset')",
    ),
});

export const readGuideTool: ToolDefinition<z.infer<typeof readGuideSchema>> = {
  name: "read_guide",
  description:
    "Read a detailed instruction guide. Use this when the system prompt tells you to load a guide before implementing a feature.",
  inputSchema: readGuideSchema,
  defaultConsent: "always",

  getConsentPreview: (args) => `Read guide: ${args.guide}`,

  buildXml: (args) => {
    if (!args.guide) return undefined;
    return `<dyad-read-guide name="${escapeXmlAttr(args.guide)}"></dyad-read-guide>`;
  },

  execute: async (args, ctx) => {
    const name = resolveGuideName(args.guide);
    const content = name ? GUIDES[name] : undefined;
    // Seltra client code is framework-independent browser TypeScript.
    if (name === "seltra-services" && content) return content;
    if (!name || !content) {
      // A guessed guide name must not end the run (it once stopped a Plan turn on "add-payments"): tell the model
      // what exists and let it carry on.
      return `No guide is named "${args.guide}". Available guides: ${Object.keys(GUIDES).join(", ")}. Payments, checkout, products, orders, customers, bookings and other Seltra commerce features are all in "seltra-services".`;
    }
    // Fixture setup runs in Node and is identical across app frameworks.
    if (args.guide === "custom-supabase-test-fixtures") return content;
    return renderGuide(content, ctx.frameworkType, {
      enableAppPreviewDomains: readSettings().enableAppPreviewDomains,
    });
  },
};
