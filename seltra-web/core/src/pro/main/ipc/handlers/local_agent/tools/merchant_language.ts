/**
 * What a merchant may be shown by the planner. Merchants are not developers, and Seltra takes real payments:
 * a plan or question must never offer a simulated checkout, and never describe what the app is built with.
 */

const PAYMENT = String.raw`(?:payments?|checkout|pay(?:ing)?|mo ?mo|mobile money|momo step|card)`;
const PRETEND = String.raw`(?:simulat\w*|fake|mock(?:ed)?|dummy|pretend)`;
const SIMULATED_PAYMENT = new RegExp(String.raw`\b${PRETEND}\b[^.;\n]{0,60}\b${PAYMENT}\b|\b${PAYMENT}\b[^.;\n]{0,40}\b${PRETEND}\b`, "i");

// File names and the tools the app is made with. "React" alone is common enough in plain English ("customers react"),
// so it counts only next to the words that make it technical.
const APP_STRUCTURE = /\b[\w./-]+\.(?:tsx|jsx|ts|js|css|html|json)\b|\bsrc\/|\b(?:shadcn|tailwind|vite|typescript|react (?:app|router|context|component|hook|query)|react\/|usestate|useeffect|localstorage|zustand)\b|\bstarter (?:app|template|project)\b|\bcomponents?\b/i;

export const SELTRA_PAYMENTS_NOTE =
  "Seltra Payments takes real Mobile Money (MTN MoMo, Telecel Cash, AT Money) and cards for every store Seltra builds, so a simulated, fake or mock payment is never offered. Checkout hands the customer to Seltra Payments and the order is recorded when they pay (read the seltra-services guide).";

export function offersSimulatedPayment(text: string): boolean {
  return SIMULATED_PAYMENT.test(text);
}

export function describesAppStructure(text: string): boolean {
  return APP_STRUCTURE.test(text);
}

/** Problems that stop a plan from being shown to the merchant, each phrased as what to change. Empty when it may be shown. */
export function planProblems(plan: { title?: string; summary?: string; plan?: string }): string[] {
  const text = [plan.title, plan.summary, plan.plan].filter(Boolean).join("\n");
  const problems: string[] = [];
  if (offersSimulatedPayment(text)) problems.push(`It offers a simulated payment. ${SELTRA_PAYMENTS_NOTE}`);
  if (describesAppStructure(text))
    problems.push("It describes how the app is built (file names, folders, components, libraries or the starter). The merchant reads this plan: describe pages, what customers see and do, products, prices, payment and delivery, in plain words.");
  return problems;
}
