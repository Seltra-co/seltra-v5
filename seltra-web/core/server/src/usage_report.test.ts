import { describe, expect, it } from "vitest";
import { usageReport, usageReportHtml, type ReportEvent } from "./usage_report.js";

const model = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
const event = (over: Partial<ReportEvent>): ReportEvent => ({
  workspaceId: "w1", userId: "u1", role: "builder", model, inputTokens: 1_000_000, cachedInputTokens: 900_000, outputTokens: 0,
  ok: true, latencyMs: 10_000, runId: "r1", estimated: false, createdAt: "2026-12-08T10:00:10Z", ...over,
});

describe("usage report", () => {
  it("totals cost by user, project, mode, model and provider, with cache savings", () => {
    const report = usageReport([event({}), event({ userId: "u2", workspaceId: "w2", role: "chat", runId: "", ok: false })], {});
    expect(report.costUsd).toBeCloseTo(2 * (0.03 + 0.0054), 3);
    expect(report.cacheSavedUsd).toBeCloseTo(2 * 0.2646, 3);
    expect(report.byUser.map((row) => row.key).sort()).toEqual(["u1", "u2"]);
    expect(report.byMode.map((row) => row.key).sort()).toEqual(["builder", "chat"]);
    expect(report.byProvider).toHaveLength(1);
    expect(report.byProvider[0].failed).toBe(1);
  });

  it("measures a run from its first call's start to its last call's end", () => {
    const report = usageReport([event({}), event({ createdAt: "2026-12-08T10:01:00Z" })], {});
    expect(report.speed.edit).toEqual({ runs: 1, p50Seconds: 60, p90Seconds: 60 });
  });

  it("escapes ids in the page", () => {
    expect(usageReportHtml(usageReport([event({ userId: "<b>" })], {}), 7)).toContain("&lt;b>".replace(">", "&gt;"));
  });
});
