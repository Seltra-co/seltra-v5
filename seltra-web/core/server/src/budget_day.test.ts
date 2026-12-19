import { describe, expect, it } from "vitest";
import { rollBudgetDay, utcDayKey } from "./budget_day.js";

const at = (iso: string) => Date.parse(iso);

describe("workspace daily budget", () => {
  it("starts a fresh day at midnight UTC, so yesterday's use never blocks today", () => {
    const state = { day: { requests: 900, tokens: 20_012_188, startedAt: at("2026-12-19T01:00:00Z") }, runs: new Map() };
    expect(rollBudgetDay(state, at("2026-12-19T23:59:00Z"))).toBe(false);
    expect(state.day.tokens).toBe(20_012_188);
    expect(rollBudgetDay(state, at("2026-12-20T00:01:00Z"))).toBe(true);
    expect(state.day).toMatchObject({ requests: 0, tokens: 0 });
    expect(rollBudgetDay(state, at("2026-12-20T09:00:00Z"))).toBe(false);
  });

  it("forgets runs that ended more than a day ago and keeps recent ones", () => {
    const runs = new Map([
      ["old", { requests: 1, tokens: 1, startedAt: at("2026-12-18T01:00:00Z") }],
      ["recent", { requests: 1, tokens: 1, startedAt: at("2026-12-19T23:00:00Z") }],
    ]);
    const state = { day: { requests: 1, tokens: 1, startedAt: at("2026-12-19T10:00:00Z") }, runs };
    rollBudgetDay(state, at("2026-12-20T05:00:00Z"));
    expect([...state.runs.keys()]).toEqual(["recent"]);
  });

  it("names the UTC day", () => {
    expect(utcDayKey(at("2026-12-19T23:59:59Z"))).toBe("2026-12-19");
  });
});

import { workspaceDailyTokenCap } from "./budget_day.js";

describe("daily token cap", () => {
  it("is wider for merchants whose use is paid from credits, and unchanged for everyone else", () => {
    expect(workspaceDailyTokenCap(20_000_000, true)).toBe(200_000_000);
    expect(workspaceDailyTokenCap(20_000_000, false)).toBe(20_000_000);
  });
});
