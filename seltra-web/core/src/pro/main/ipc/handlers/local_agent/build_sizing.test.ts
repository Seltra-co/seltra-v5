import { describe, expect, it } from "vitest";
import { BUILD_TIERS, buildSizingFor, effectiveStepLimit } from "./build_sizing";

describe("buildSizingFor", () => {
  it("does not apply before the blueprint is approved or when it has no size", () => {
    expect(buildSizingFor(undefined)).toBeUndefined();
    expect(buildSizingFor({ complexity: "trivial", approved: false })).toBeUndefined();
    expect(buildSizingFor({ approved: true })).toBeUndefined();
  });

  it("gives a trivial app a low hard cap and tells the builder its budget", () => {
    const sizing = buildSizingFor({ complexity: "trivial", approved: true })!;
    expect(sizing.complexity).toBe("trivial");
    expect(sizing.stepCap).toBe(BUILD_TIERS.trivial.stepCap);
    expect(sizing.prompt).toContain('tier="trivial"');
    expect(sizing.prompt).toContain(`stopped automatically at ${BUILD_TIERS.trivial.stepCap} steps`);
    expect(sizing.prompt).toContain(`at most ${BUILD_TIERS.trivial.maxTodos} todo items`);
  });

  it("orders the tiers so bigger apps get more room", () => {
    expect(BUILD_TIERS.trivial.stepCap).toBeLessThan(BUILD_TIERS.standard.stepCap);
    expect(BUILD_TIERS.standard.stepCap).toBeLessThan(BUILD_TIERS.full.stepCap);
    for (const tier of Object.values(BUILD_TIERS)) expect(tier.targetSteps).toBeLessThan(tier.stepCap);
  });
});

describe("effectiveStepLimit", () => {
  it("keeps the configured limit when there is no sizing", () => {
    expect(effectiveStepLimit(100, undefined)).toBe(100);
  });

  it("lowers the limit to the tier cap, but never raises it above the user's setting", () => {
    const trivial = buildSizingFor({ complexity: "trivial", approved: true });
    expect(effectiveStepLimit(100, trivial)).toBe(BUILD_TIERS.trivial.stepCap);
    expect(effectiveStepLimit(5, trivial)).toBe(5);
  });
});
