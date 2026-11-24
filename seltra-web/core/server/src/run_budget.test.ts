import { describe, expect, it, vi } from "vitest";
import { RunBudgets, callCost, type MeteringRates, type RunBudgetBackend } from "./run_budget.js";

const rates: MeteringRates = { minCharge: 1, cachedRate: 0.1, weights: { reasoning: 1, default: 1, fast: 1, vision: 1, image: 1 } };
const ctx = { tenantId: "t1", workspaceId: "w1", userId: "u1", runId: "run-1" };

function backend(held = 100) {
  const reserves: number[] = [];
  const settles: Array<{ reservationId: string; items: unknown[] }> = [];
  const impl: RunBudgetBackend = {
    reserveRun: vi.fn(async () => {
      reserves.push(held);
      return { held, balance: 1000, rates };
    }),
    settleRun: vi.fn(async (input) => {
      settles.push({ reservationId: input.reservationId, items: input.items });
      return {};
    }),
  };
  return { impl, reserves, settles };
}

const budgets = (b: RunBudgetBackend, extra: Partial<ConstructorParameters<typeof RunBudgets>[0]> = {}) =>
  new RunBudgets({ backend: b, requestedCredits: 100, idleFlushMs: 1_000_000, turnEndFlushMs: 1_000_000, sleep: async () => undefined, log: () => undefined, ...extra });

describe("callCost", () => {
  it("matches the Backend rule: weighted thousands, cached input at the cached rate, per-call minimum", () => {
    expect(callCost(rates, "default", 20_000, 5_000)).toBe(25);
    expect(callCost(rates, "fast", 1000, 0, 1000)).toBe(1);
    expect(callCost({ ...rates, weights: { ...rates.weights, reasoning: 2 } }, "reasoning", 3000, 1000)).toBe(8);
  });
});

describe("RunBudgets", () => {
  it("makes one reservation for many calls and one settlement for the whole run", async () => {
    const b = backend(1000);
    const run = budgets(b.impl);
    for (let i = 0; i < 12; i += 1) {
      const ticket = await run.begin(ctx, { role: "default", estimatedTokensIn: 2000, maxTokensOut: 1000 });
      run.end(ticket, { tokensIn: 2000, tokensOut: 500, cachedTokensIn: 1000, ok: true });
    }
    expect(b.reserves.length).toBe(1);
    expect(b.settles.length).toBe(0);
    await run.flushAll();
    expect(b.settles.length).toBe(1);
    expect(b.settles[0].items).toEqual([{ role: "default", calls: 12, tokensIn: 24_000, tokensOut: 6_000, cachedTokensIn: 12_000 }]);
  });

  it("refuses a call that the hold cannot cover when it is the first one, never sending it", async () => {
    const b = backend(3);
    const run = budgets(b.impl);
    await expect(run.begin(ctx, { role: "default", estimatedTokensIn: 10_000, maxTokensOut: 4_000 })).rejects.toMatchObject({ status: 402 });
  });

  it("settles a used-up hold and takes a fresh one, so a run can never overspend its hold", async () => {
    const b = backend(30);
    const run = budgets(b.impl);
    const spent: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const ticket = await run.begin(ctx, { role: "default", estimatedTokensIn: 8_000, maxTokensOut: 2_000 });
      run.end(ticket, { tokensIn: 8_000, tokensOut: 2_000, cachedTokensIn: 0, ok: true });
      spent.push(10);
    }
    await run.flushAll();
    expect(b.reserves.length).toBeGreaterThan(1);
    const total = b.settles.flatMap((s) => s.items as Array<{ calls: number }>).reduce((n, i) => n + i.calls, 0);
    expect(total).toBe(6);
    for (const settle of b.settles) {
      const calls = (settle.items as Array<{ calls: number }>).reduce((n, i) => n + i.calls, 0);
      expect(calls * 10).toBeLessThanOrEqual(30);
    }
  });

  it("does not bill failed calls", async () => {
    const b = backend(1000);
    const run = budgets(b.impl);
    const ok = await run.begin(ctx, { role: "fast", estimatedTokensIn: 1000, maxTokensOut: 500 });
    run.end(ok, { tokensIn: 1000, tokensOut: 100, cachedTokensIn: 0, ok: true });
    const bad = await run.begin(ctx, { role: "fast", estimatedTokensIn: 1000, maxTokensOut: 500 });
    run.end(bad, { tokensIn: 0, tokensOut: 0, cachedTokensIn: 0, ok: false });
    await run.flushAll();
    expect((b.settles[0].items as Array<{ calls: number }>)[0].calls).toBe(1);
  });

  it("keeps the hold and retries when settlement fails, and a repeat flush is harmless", async () => {
    const b = backend(1000);
    let fail = true;
    (b.impl.settleRun as ReturnType<typeof vi.fn>).mockImplementation(async (input: { reservationId: string; items: unknown[] }) => {
      if (fail) throw new Error("db down");
      b.settles.push({ reservationId: input.reservationId, items: input.items });
      return {};
    });
    const run = budgets(b.impl, { idleFlushMs: 1_000_000 });
    const ticket = await run.begin(ctx, { role: "default", estimatedTokensIn: 1000, maxTokensOut: 500 });
    run.end(ticket, { tokensIn: 1000, tokensOut: 200, cachedTokensIn: 0, ok: true });
    await expect(run.flushAll()).resolves.toBeUndefined();
    expect(b.settles.length).toBe(0);
    fail = false;
    await run.flushAll();
    await run.flushAll();
    expect(b.settles.length).toBe(1);
  });

  it("sends the Backend only the fields its settlement contract allows (it rejects unknown ones)", async () => {
    const b = backend(1000);
    const run = budgets(b.impl);
    const ticket = await run.begin(ctx, { role: "default", estimatedTokensIn: 1000, maxTokensOut: 500 });
    run.end(ticket, { tokensIn: 1000, tokensOut: 100, cachedTokensIn: 0, ok: true });
    await run.flushAll();
    const sent = (b.impl.settleRun as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(["items", "reservationId", "tenantId", "userId", "workspaceId"]);
  });

  it("settles shortly after the chat turn ends", async () => {
    vi.useFakeTimers();
    const b = backend(1000);
    const run = budgets(b.impl, { turnEndFlushMs: 10 });
    const ticket = await run.begin(ctx, { role: "default", estimatedTokensIn: 1000, maxTokensOut: 500 });
    run.end(ticket, { tokensIn: 1000, tokensOut: 200, cachedTokensIn: 0, ok: true });
    run.turnEnded("t1");
    await vi.advanceTimersByTimeAsync(50);
    vi.useRealTimers();
    expect(b.settles.length).toBe(1);
  });
});
