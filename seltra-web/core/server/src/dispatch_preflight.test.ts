import { describe, expect, it, vi } from "vitest";
import { classifyDispatch } from "./dispatch_preflight.js";
import { RunBudgetError, RunBudgets, type MeteringRates, type RunBudgetBackend } from "./run_budget.js";

const submit = (intent: Record<string, unknown>) =>
  JSON.stringify({
    args: [{ machine: "chat", messageId: "m1", encodedEvent: { type: "SUBMIT", intent: { invocationRef: { kind: "chat-stream", entityKey: 1 }, prompt: "hi", ...intent } } }],
    undefinedArgs: [],
  });

describe("classifyDispatch", () => {
  it("treats Build and Plan prompts as metered and Chat as free", () => {
    expect(classifyDispatch("distributed-machine:dispatch", submit({ requestedChatMode: "build" }))).toEqual({ kind: "prompt", mode: "build", metered: true, attachments: 0 });
    expect(classifyDispatch("distributed-machine:dispatch", submit({ requestedChatMode: "plan" }))).toMatchObject({ mode: "plan", metered: true });
    expect(classifyDispatch("distributed-machine:dispatch", submit({ requestedChatMode: "ask" }))).toMatchObject({ mode: "ask", metered: false });
  });

  it("counts attachments without reading them", () => {
    const result = classifyDispatch("distributed-machine:dispatch", Buffer.from(submit({ requestedChatMode: "build", attachments: [{ name: "a.png" }, { name: "b.pdf" }] })));
    expect(result).toMatchObject({ kind: "prompt", attachments: 2 });
  });

  it("falls back to metered Build for a missing or unknown mode", () => {
    expect(classifyDispatch("distributed-machine:dispatch", submit({}))).toMatchObject({ mode: "build", metered: true });
    expect(classifyDispatch("distributed-machine:dispatch", submit({ requestedChatMode: "free-please" }))).toMatchObject({ mode: "build", metered: true });
  });

  it("ignores every other channel, event and malformed body", () => {
    expect(classifyDispatch("get-app", submit({ requestedChatMode: "build" }))).toEqual({ kind: "other" });
    expect(classifyDispatch("distributed-machine:dispatch", JSON.stringify({ args: [{ encodedEvent: { type: "CANCEL" } }] }))).toEqual({ kind: "other" });
    expect(classifyDispatch("distributed-machine:dispatch", JSON.stringify({ args: [{ encodedEvent: { type: "SUBMIT", intent: { invocationRef: { kind: "image" } } } }] }))).toEqual({ kind: "other" });
    expect(classifyDispatch("distributed-machine:dispatch", "{not json")).toEqual({ kind: "other" });
  });
});

const rates: MeteringRates = { minCharge: 1, cachedRate: 0.1, weights: { reasoning: 1, default: 1, fast: 1, vision: 1, image: 1 } };
const ctx = { tenantId: "t1", workspaceId: "w1", userId: "u1", runId: "t1-2026-12-10" };

describe("RunBudgets.hold (prompt preflight)", () => {
  it("opens the hold before any model call, and the first model call reuses it", async () => {
    const reserveRun = vi.fn(async () => ({ held: 500, balance: 500, rates }));
    const backend: RunBudgetBackend = { reserveRun, settleRun: vi.fn(async () => ({})) };
    const budgets = new RunBudgets({ backend, requestedCredits: 500, sleep: async () => undefined, log: () => undefined });
    await expect(budgets.hold(ctx)).resolves.toEqual({ held: 500, available: 500 });
    const ticket = await budgets.begin(ctx, { role: "default", estimatedTokensIn: 1000, maxTokensOut: 1000 });
    budgets.end(ticket, { tokensIn: 1000, tokensOut: 100, cachedTokensIn: 0, ok: true });
    expect(reserveRun).toHaveBeenCalledTimes(1);
  });

  it("passes the Backend's refusal through, with nothing held", async () => {
    const refusal = Object.assign(new Error("A complete first build needs about 5 credits and you have 0."), { status: 402, code: "insufficient" });
    const backend: RunBudgetBackend = { reserveRun: vi.fn(async () => { throw refusal; }), settleRun: vi.fn(async () => ({})) };
    const budgets = new RunBudgets({ backend, requestedCredits: 500, sleep: async () => undefined, log: () => undefined });
    await expect(budgets.hold(ctx)).rejects.toBe(refusal);
    expect(backend.settleRun).not.toHaveBeenCalled();
  });

  it("refuses an empty hold", async () => {
    const backend: RunBudgetBackend = { reserveRun: vi.fn(async () => ({ held: 0, balance: 0, rates })), settleRun: vi.fn(async () => ({})) };
    const budgets = new RunBudgets({ backend, requestedCredits: 500, sleep: async () => undefined, log: () => undefined });
    await expect(budgets.hold(ctx)).rejects.toBeInstanceOf(RunBudgetError);
  });

  it("returns an unused hold in full when no model call follows", async () => {
    vi.useFakeTimers();
    try {
      const settleRun = vi.fn(async (_input: { items: unknown[] }) => ({}));
      const backend: RunBudgetBackend = { reserveRun: vi.fn(async () => ({ held: 500, balance: 500, rates })), settleRun };
      const budgets = new RunBudgets({ backend, requestedCredits: 500, sleep: async () => undefined, log: () => undefined });
      await budgets.hold(ctx, 1_000);
      await vi.advanceTimersByTimeAsync(1_100);
      expect(settleRun).toHaveBeenCalledTimes(1);
      expect(settleRun.mock.calls[0][0]).toMatchObject({ items: [] });
    } finally {
      vi.useRealTimers();
    }
  });

  it("shares one reservation between duplicate sends", async () => {
    const reserveRun = vi.fn(async () => ({ held: 500, balance: 500, rates }));
    const budgets = new RunBudgets({ backend: { reserveRun, settleRun: vi.fn(async () => ({})) }, requestedCredits: 500, sleep: async () => undefined, log: () => undefined });
    await Promise.all([budgets.hold(ctx), budgets.hold(ctx), budgets.hold(ctx)]);
    expect(reserveRun).toHaveBeenCalledTimes(1);
  });
});
