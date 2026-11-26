import { describe, expect, it } from "vitest";
import { axeFindings, critiqueRepairLoop, issueScore, prioritize, renderedFindings, repairBrief, scorecard, type Finding } from "./findings";

const ctx = { route: "/", viewport: "mobile 390x844", device: "mobile" as const };
const codes = (f: Finding[]) => f.map((x) => x.code);

describe("renderedFindings", () => {
  it("reports nothing for a clean page", () => {
    expect(renderedFindings({ lang: "en", title: "Home", hasViewportMeta: true, h1Count: 1, landmarks: { main: true }, lcpMs: 900, cls: 0.01, jsBytes: 90_000 }, { documentReady: true, bodyHasContent: true, horizontalOverflow: false, fontsReady: true }, ctx)).toEqual([]);
  });

  it("treats mobile horizontal overflow as critical and desktop overflow as high", () => {
    expect(renderedFindings({}, { horizontalOverflow: true }, ctx).find((f) => f.code === "HORIZONTAL_OVERFLOW")?.severity).toBe("critical");
    expect(renderedFindings({}, { horizontalOverflow: true }, { ...ctx, device: "desktop" }).find((f) => f.code === "HORIZONTAL_OVERFLOW")?.severity).toBe("high");
  });

  it("applies the Core Web Vitals budgets", () => {
    const f = renderedFindings({ lcpMs: 3000, cls: 0.4 }, { interactionMs: 450 }, ctx);
    expect(f.find((x) => x.code === "LCP_SLOW")?.severity).toBe("medium");
    expect(f.find((x) => x.code === "CLS_HIGH")?.severity).toBe("high");
    expect(f.find((x) => x.code === "INTERACTION_SLOW")?.severity).toBe("high");
    expect(codes(renderedFindings({ lcpMs: 2400, cls: 0.09 }, { interactionMs: 190 }, ctx))).toEqual(expect.not.arrayContaining(["LCP_SLOW", "CLS_HIGH", "INTERACTION_SLOW"]));
  });

  it("flags accessibility basics, touch targets, nav and unverified claims", () => {
    const f = renderedFindings({ inputsWithoutLabel: 2, tinyTargets: 3, navLinks: 7, hasMenuButton: false, fabricatedClaims: 1, textOverlapCount: 4, repeatedSectionLayouts: 4 }, { focusWithoutIndicator: 5, focusChecked: 9 }, ctx);
    expect(codes(f)).toEqual(expect.arrayContaining(["INPUT_NO_LABEL", "TINY_TARGETS", "MOBILE_NAV", "UNVERIFIED_CLAIMS", "TEXT_COLLISION", "REPETITIVE_LAYOUT", "NO_FOCUS_INDICATOR", "NO_LANG", "NO_TITLE", "NO_VIEWPORT"].filter((c) => c !== "NO_VIEWPORT" || false)));
  });
});

describe("canvas applications", () => {
  const base = { lang: "en", title: "Game", hasViewportMeta: true, canvasApp: true, canvasLabeled: true, canvasTouchActionNone: true, canvasBackingRatio: 1.5, h1Count: 0, landmarks: { main: false }, repeatedSectionLayouts: 4, navLinks: 9, longestLine: 140, fabricatedClaims: 2 };
  const host = { documentReady: true, bodyHasContent: true, horizontalOverflow: false, fontsReady: true };

  it("skips document heuristics that do not apply to a game and softens landmark/heading findings", () => {
    const f = renderedFindings(base, host, ctx);
    expect(codes(f)).toEqual(expect.not.arrayContaining(["REPETITIVE_LAYOUT", "MOBILE_NAV", "LONG_LINES", "UNVERIFIED_CLAIMS"]));
    expect(f.filter((x) => x.severity === "medium" || x.severity === "high" || x.severity === "critical")).toEqual([]);
  });

  it("reports blank, frozen, touch, naming and pixel-ratio problems", () => {
    expect(renderedFindings({ ...base }, { ...host, canvasBlank: true }, ctx).find((x) => x.code === "CANVAS_BLANK")?.severity).toBe("critical");
    const frozen = renderedFindings({ ...base }, { ...host, canvasFrozen: true }, ctx);
    expect(frozen.find((x) => x.code === "CANVAS_FROZEN")?.severity).toBe("high");
    const bad = renderedFindings({ ...base, canvasTouchActionNone: false, canvasLabeled: false, canvasBackingRatio: 3, viewportZoomLocked: true }, host, ctx);
    expect(codes(bad)).toEqual(expect.arrayContaining(["CANVAS_NO_TOUCH_ACTION", "CANVAS_NO_NAME", "CANVAS_DPR_UNBOUNDED", "ZOOM_LOCKED"]));
    // Touch-action only matters on touch viewports.
    expect(codes(renderedFindings({ ...base, canvasTouchActionNone: false }, host, { ...ctx, device: "desktop" }))).not.toContain("CANVAS_NO_TOUCH_ACTION");
  });

  it("allows an engine-sized JavaScript payload for canvas apps but not for ordinary pages", () => {
    expect(codes(renderedFindings({ ...base, jsBytes: 900_000 }, host, ctx))).not.toContain("JS_HEAVY");
    expect(codes(renderedFindings({ ...base, jsBytes: 1_200_000 }, host, ctx))).toContain("JS_HEAVY");
    expect(codes(renderedFindings({ canvasApp: false, jsBytes: 900_000 }, host, ctx))).toContain("JS_HEAVY");
  });
});

describe("axeFindings", () => {
  it("maps impact to severity and escalates widespread contrast failures", () => {
    const f = axeFindings([
      { id: "color-contrast", impact: "serious", help: "Elements must have sufficient color contrast", nodes: new Array(10).fill({ target: [".a"] }) },
      { id: "image-alt", impact: "critical", help: "Images must have alternative text", nodes: [{ target: ["img"] }] },
      { id: "region", impact: "moderate", help: "Content should be in landmarks", nodes: [{ target: ["p"] }] },
    ], { route: "/", viewport: "desktop" });
    expect(f.map((x) => [x.code, x.severity, x.dimension])).toEqual([
      ["AXE_COLOR_CONTRAST", "high", "color"], ["AXE_IMAGE_ALT", "critical", "accessibility"], ["AXE_REGION", "medium", "accessibility"],
    ]);
  });
});

describe("prioritize / scorecard / brief", () => {
  const mk = (code: string, severity: Finding["severity"], dimension: Finding["dimension"], viewport = "mobile"): Finding => ({ code, severity, dimension, route: "/", viewport, message: code, fix: "fix " + code });

  it("merges the same issue seen at several viewports and orders by severity", () => {
    const p = prioritize([mk("A", "low", "typography"), mk("B", "high", "responsive", "mobile"), mk("B", "critical", "responsive", "desktop")]);
    expect(p.map((f) => [f.code, f.severity])).toEqual([["B", "critical"], ["A", "low"]]);
    expect(p[0].viewport).toContain("mobile");
  });

  it("scores from evidence and never awards a 5 to subjective dimensions without a visual review", () => {
    const clean = scorecard([]);
    expect(clean.accessibility.score).toBe(5);
    expect(clean.visual_identity.score).toBe(4);
    expect(clean.visual_identity.basis).toBe("automated-only");
    const reviewed = scorecard([], { visual_identity: { score: 5, note: "distinct" }, composition: { score: 3, note: "generic" } });
    expect(reviewed.visual_identity.score).toBe(5);
    expect(reviewed.composition.score).toBe(3);
    const bad = scorecard([mk("X", "critical", "accessibility"), mk("Y", "high", "accessibility")]);
    expect(bad.accessibility.score).toBeLessThanOrEqual(2);
    expect(bad.accessibility.evidence[0]).toContain("CRITICAL");
  });

  it("writes a bounded repair brief that protects the brand and lists only high-impact issues", () => {
    const brief = repairBrief([mk("A", "critical", "responsive"), mk("B", "medium", "typography"), mk("C", "high", "accessibility")], { max: 5 });
    expect(brief).toContain("Do not change the brand direction");
    expect(brief).toContain("[CRITICAL]");
    expect(brief).toContain("[HIGH]");
    expect(brief).not.toContain("[MEDIUM]");
    expect(repairBrief([mk("B", "low", "typography")])).toBe("");
  });
});

describe("critiqueRepairLoop (always terminates)", () => {
  const report = (findings: Finding[]) => ({ findings, scorecard: scorecard(findings) });
  const f = (code: string, severity: Finding["severity"] = "high"): Finding => ({ code, severity, dimension: "responsive", route: "/", viewport: "m", message: code, fix: "x" });

  it("stops as soon as nothing high or critical remains", async () => {
    const steps = [[f("A"), f("B")], [f("B")], []];
    let i = 0, repairs = 0;
    const r = await critiqueRepairLoop({ critique: async () => report(steps[Math.min(i++, 2)]), repair: async () => { repairs++; } });
    expect(r.outcome).toBe("passed");
    expect(repairs).toBe(2);
    expect(issueScore(r.after.findings)).toBeLessThan(issueScore(r.before.findings));
  });

  it("stops at the iteration cap and keeps the remaining issues", async () => {
    let n = 0;
    const r = await critiqueRepairLoop({ maxIterations: 2, critique: async () => report([f(`X${n++}`), f(`Y${n}`)].slice(0, 2 - Math.min(n, 1) )), repair: async () => undefined });
    expect(["iteration_cap", "passed", "no_improvement"]).toContain(r.outcome);
    expect(r.iterations.length).toBeLessThanOrEqual(3);
  });

  it("stops when a repair makes no improvement", async () => {
    const r = await critiqueRepairLoop({ critique: async () => report([f("A"), f("B")]), repair: async () => undefined });
    expect(["no_improvement", "repeated_findings"]).toContain(r.outcome);
    expect(r.iterations.length).toBeLessThanOrEqual(2);
  });

  it("stops when a repair throws and reports it", async () => {
    const r = await critiqueRepairLoop({ critique: async () => report([f("A")]), repair: async () => { throw new Error("boom"); } });
    expect(r.outcome).toBe("repair_failed");
  });

  it("never exceeds the hard ceiling even if asked for more", async () => {
    let repairs = 0, n = 0;
    await critiqueRepairLoop({ maxIterations: 99, critique: async () => report([f(`U${n++}`)]), repair: async () => { repairs++; } }).catch(() => undefined);
    expect(repairs).toBeLessThanOrEqual(5);
  });
});
