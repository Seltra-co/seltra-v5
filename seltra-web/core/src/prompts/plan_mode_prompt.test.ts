import { describe, expect, it } from "vitest";
import { constructPlanModePrompt } from "./plan_mode_prompt";

describe("constructPlanModePrompt", () => {
  it("asks at most three focused clarification questions a round", () => {
    const prompt = constructPlanModePrompt(undefined);

    expect(prompt).toContain("Ask at most 3 focused questions in one round");
    expect(prompt).toContain("only what is needed to resolve meaningful ambiguity");
    expect(prompt).not.toContain("Ask up to 5 focused questions");
  });

  it("knows Seltra already provides payments, orders and accounts", () => {
    const prompt = constructPlanModePrompt(undefined);

    expect(prompt).toContain("Seltra Payments takes real Mobile Money");
    expect(prompt).toContain("never offer a simulated or fake checkout");
    expect(prompt).toContain("`seltra-services` guide");
    expect(prompt).toContain("Do not spend questions on colours, fonts or visual style");
  });

  it("never tells the merchant what the app is built with", () => {
    const prompt = constructPlanModePrompt(undefined);

    expect(prompt).toContain("Never tell them what the app is built with or how it is organised");
    expect(prompt).not.toContain("I noticed you're using");
  });
});
