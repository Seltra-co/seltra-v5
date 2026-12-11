import { describe, expect, it } from "vitest";
import { describesAppStructure, offersSimulatedPayment, planProblems } from "./merchant_language";

describe("merchant language", () => {
  it("catches a simulated payment however it is phrased", () => {
    expect(offersSimulatedPayment("checkout with a simulated Mobile Money payment")).toBe(true);
    expect(offersSimulatedPayment("Simulated MoMo: pick network, enter number, Pay")).toBe(true);
    expect(offersSimulatedPayment("a mock checkout for now")).toBe(true);
    expect(offersSimulatedPayment("Customers pay with Mobile Money through Seltra Payments")).toBe(false);
    expect(offersSimulatedPayment("placeholder photos until the real ones arrive; checkout uses Seltra Payments")).toBe(false);
  });

  it("catches app structure but not plain words", () => {
    expect(describesAppStructure("The app is a blank shadcn/React starter")).toBe(true);
    expect(describesAppStructure("Update src/App.tsx with the cart")).toBe(true);
    expect(describesAppStructure("tailwind.config.ts gets the fonts")).toBe(true);
    expect(describesAppStructure("A reusable ProductCard component")).toBe(true);
    expect(describesAppStructure("Customers react well to clear prices; the shop page lists every product")).toBe(false);
  });

  it("says what to change in a plan, and nothing for a good one", () => {
    expect(planProblems({ title: "Nkuto Naturals", plan: "## What customers see\nA home page, a shop and Mobile Money checkout through Seltra Payments." })).toEqual([]);
    const problems = planProblems({ summary: "checkout with a simulated Mobile Money payment", plan: "Edit src/pages/Index.tsx" });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("Seltra Payments takes real Mobile Money");
    expect(problems[1]).toContain("in plain words");
  });
});

import { isUnfitForMerchant } from "./planning_questionnaire";

describe("questions shown to the merchant", () => {
  it("drops a question offering a pretend Mobile Money step or talking about the app's insides", () => {
    expect(isUnfitForMerchant({ question: "How should the Mobile Money step behave?", options: ["Simulated MoMo: pick network, enter number, Pay", "Simpler: land on a confirmation screen"] })).toBe(true);
    expect(isUnfitForMerchant({ question: "Should I keep the shadcn starter layout?", options: ["Yes", "No"] })).toBe(true);
    expect(isUnfitForMerchant({ question: "Should the shop page have category filters and search?", options: ["Yes", "No"] })).toBe(false);
  });
});
