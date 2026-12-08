import { describe, expect, it, vi } from "vitest";
import {
  ChatRateLimiter,
  IMAGE_PART_TOKENS,
  ProviderSpendGuard,
  affordableFallbacks,
  callCostUsd,
  estimatePromptTokens,
  messagesForProvider,
  modelInfo,
  parseModelRef,
} from "./model_catalog.js";

const legacyEstimate = (value: unknown) => Math.ceil(JSON.stringify(value).length / 4);

describe("estimatePromptTokens", () => {
  // Root cause of "Prompt too long for Seltra builder (309714 > 261632 tokens)": an inlined screenshot.
  const screenshot = "data:image/png;base64," + "A".repeat(1_200_000);
  const messages = [
    { role: "system", content: "You are the Seltra builder." },
    { role: "user", content: [{ type: "text", text: "Fix the hero layout" }, { type: "image_url", image_url: { url: screenshot } }] },
  ];

  it("reproduces the old estimate rejecting a small prompt with one screenshot", () => {
    expect(legacyEstimate(messages)).toBeGreaterThan(261_632);
  });

  it("counts an image part as a fixed token cost, not its base64 length", () => {
    const tokens = estimatePromptTokens(messages);
    expect(tokens).toBeGreaterThanOrEqual(IMAGE_PART_TOKENS);
    expect(tokens).toBeLessThan(IMAGE_PART_TOKENS + 200);
  });

  it("counts bare data URLs (non OpenAI shapes) as images too", () => {
    expect(estimatePromptTokens([{ role: "user", content: screenshot }])).toBeLessThan(IMAGE_PART_TOKENS + 50);
  });

  it("does not under-count code text", () => {
    const code = "export function App() {\n  return <div className=\"p-4\">Hello</div>\n}\n".repeat(2000);
    const tokens = estimatePromptTokens([{ role: "user", content: code }]);
    expect(tokens).toBeGreaterThanOrEqual(Math.ceil(code.length / 4));
  });

  it("counts tool schemas when given", () => {
    const tools = [{ type: "function", function: { name: "write_file", description: "x".repeat(3500), parameters: { type: "object" } } }];
    expect(estimatePromptTokens([], tools)).toBeGreaterThanOrEqual(1000);
  });
});

describe("model references and prices", () => {
  it("parses bare Workers AI ids and provider-prefixed ids", () => {
    expect(parseModelRef("@cf/zai-org/glm-5.3")).toMatchObject({ provider: "cloudflare", model: "@cf/zai-org/glm-5.3" });
    expect(parseModelRef("groq:openai/gpt-oss-20b")).toMatchObject({ provider: "groq", model: "openai/gpt-oss-20b" });
  });

  it("prices cached input separately", () => {
    const full = callCostUsd("@cf/deepseek-ai/deepseek-v4.1-flash-1017", 1_000_000, 0, 0);
    const cached = callCostUsd("@cf/deepseek-ai/deepseek-v4.1-flash-1017", 1_000_000, 1_000_000, 0);
    expect(full).toBeCloseTo(0.3, 6);
    expect(cached).toBeCloseTo(0.006, 6);
  });

  it("applies MODEL_PRICE_OVERRIDES", () => {
    const env = { MODEL_PRICE_OVERRIDES: JSON.stringify({ "groq:openai/gpt-oss-20b": { in: 1, out: 2 } }) } as NodeJS.ProcessEnv;
    expect(modelInfo("groq:openai/gpt-oss-20b", env)?.price).toMatchObject({ in: 1, out: 2 });
  });

  it("marks models Cloudflare retired on 2026-11-20", () => {
    expect(modelInfo("@cf/moonshotai/kimi-k2.7-code")?.retiredOn).toBe("2026-11-20");
    expect(modelInfo("@cf/zai-org/glm-5.3-flash")?.retiredOn).toBe("2026-11-20");
  });
});

describe("affordableFallbacks", () => {
  const builder = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";

  it("never falls back to a more expensive model by default", () => {
    // DeepSeek's cached input ($0.006/M) makes every other model dearer for a cache-heavy agent call.
    const paid = { GROQ_TIER: "paid" } as NodeJS.ProcessEnv;
    const result = affordableFallbacks(builder, ["@cf/zai-org/glm-5.3", "groq:openai/gpt-oss-120b"], 1, paid);
    expect(result.allowed).toEqual([]);
    expect(result.dropped).toEqual(["@cf/zai-org/glm-5.3", "groq:openai/gpt-oss-120b"]);
  });

  it("allows a cheaper fallback", () => {
    expect(affordableFallbacks("@cf/zai-org/glm-5.3", [builder], 1).allowed).toEqual([builder]);
  });

  it("drops unpriced and retired fallbacks", () => {
    const result = affordableFallbacks("@cf/zai-org/glm-5.3", ["@cf/unknown/model", "@cf/zai-org/glm-5.3-flash"], 10);
    expect(result.allowed).toEqual([]);
  });

  it("allows a bounded premium only when configured", () => {
    const paid = { GROQ_TIER: "paid" } as NodeJS.ProcessEnv;
    const result = affordableFallbacks(builder, ["groq:openai/gpt-oss-120b", "@cf/zai-org/glm-5.3"], 4, paid);
    expect(result.allowed).toEqual(["groq:openai/gpt-oss-120b"]);
    expect(result.dropped).toEqual(["@cf/zai-org/glm-5.3"]);
  });

  it("allows the builder pool's cheaper Workers AI models at ratio 4", () => {
    const result = affordableFallbacks(builder, ["@cf/thinkingmachines/inkling-2-small", "@cf/zai-org/glm-4.7-flash", "@cf/openai/gpt-oss-120b"], 4, {});
    expect(result.allowed).toEqual(["@cf/thinkingmachines/inkling-2-small", "@cf/zai-org/glm-4.7-flash"]);
    expect(result.dropped).toEqual(["@cf/openai/gpt-oss-120b"]);
  });

  it("treats free-tier Groq as free, and compares a free primary at its list price", () => {
    expect(modelInfo("groq:openai/gpt-oss-20b", {})?.price).toMatchObject({ in: 0, out: 0 });
    expect(modelInfo("groq:openai/gpt-oss-20b", { GROQ_TIER: "paid" })?.price.in).toBe(0.17);
    // A free Groq Chat primary must still allow its cheap Workers AI fallbacks.
    expect(affordableFallbacks("groq:openai/gpt-oss-20b", ["@cf/zai-org/glm-4.7-flash"], 1, {}).allowed).toEqual(["@cf/zai-org/glm-4.7-flash"]);
  });
});

describe("ProviderSpendGuard", () => {
  it("alerts before and at the ceiling, then blocks the provider", () => {
    const alert = vi.fn();
    const guard = new ProviderSpendGuard({ budgets: { cloudflare: 10 }, alertRatios: [0.5, 0.8], alert, now: () => new Date("2026-12-05T10:00:00Z") });
    guard.record("cloudflare", 4);
    expect(alert).not.toHaveBeenCalled();
    guard.record("cloudflare", 1);
    expect(alert).toHaveBeenLastCalledWith(expect.objectContaining({ event: "provider_budget_alert", ratio: 0.5 }));
    guard.record("cloudflare", 4);
    expect(guard.allows("cloudflare")).toBe(true);
    guard.record("cloudflare", 1.5);
    expect(alert).toHaveBeenLastCalledWith(expect.objectContaining({ event: "provider_budget_exhausted" }));
    expect(guard.allows("cloudflare")).toBe(false);
    expect(guard.allows("groq")).toBe(true);
  });

  it("rebuilds month-to-date spend from persisted usage", async () => {
    const guard = new ProviderSpendGuard({
      budgets: { groq: 5 },
      alertRatios: [],
      loadMonthToDate: async () => [{ provider: "groq", usd: 3 }, { provider: "groq", usd: 2.5 }],
    });
    await guard.refresh();
    expect(guard.spent("groq")).toBeCloseTo(5.5);
    expect(guard.allows("groq")).toBe(false);
  });

  it("resets at the start of a new UTC month", () => {
    let now = new Date("2026-12-31T23:59:00Z");
    const guard = new ProviderSpendGuard({ budgets: { cloudflare: 1 }, alertRatios: [], now: () => now, alert: () => undefined });
    guard.record("cloudflare", 2);
    expect(guard.allows("cloudflare")).toBe(false);
    now = new Date("2027-01-01T00:00:01Z");
    expect(guard.allows("cloudflare")).toBe(true);
  });
});

describe("ChatRateLimiter", () => {
  it("limits per minute and per day per user", () => {
    let now = Date.parse("2026-12-05T10:00:00Z");
    const limiter = new ChatRateLimiter({ perMinute: 2, perDay: 3 }, () => now);
    expect(limiter.take("u1")).toBeNull();
    expect(limiter.take("u1")).toBeNull();
    expect(limiter.take("u1")).toBe("per_minute");
    expect(limiter.take("u2")).toBeNull();
    now += 61_000;
    expect(limiter.take("u1")).toBeNull();
    now += 61_000;
    expect(limiter.take("u1")).toBe("per_day");
  });
});

describe("messagesForProvider", () => {
  const messages = [
    { role: "user", content: "What does the footer show?" },
    { role: "assistant", content: "Let me look.", reasoning_content: "The footer is in site-footer.tsx", tool_calls: [{ id: "1", type: "function", function: { name: "read_file", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "1", content: "export function Footer() {}" },
  ];

  it("drops reasoning fields Groq rejects, keeping text and tool calls", () => {
    const out = messagesForProvider("groq", messages) as Array<Record<string, unknown>>;
    expect(out[1]).not.toHaveProperty("reasoning_content");
    expect(out[1]).toMatchObject({ role: "assistant", content: "Let me look.", tool_calls: messages[1].tool_calls });
    expect(out[0]).toBe(messages[0]);
    expect(out[2]).toBe(messages[2]);
  });

  it("leaves other providers' messages unchanged", () => {
    expect(messagesForProvider("cloudflare", messages)).toBe(messages);
  });
});

describe("image input routing", () => {
  it("detects image parts anywhere in the conversation", async () => {
    const { hasImageInput } = await import("./model_catalog.js");
    expect(hasImageInput([{ role: "user", content: "hi" }])).toBe(false);
    expect(hasImageInput([{ role: "user", content: [{ type: "text", text: "x" }, { type: "image_url", image_url: { url: "data:" } }] }])).toBe(true);
  });

  it("only lets models that read images take an image request", async () => {
    const { acceptsImages } = await import("./model_catalog.js");
    expect(acceptsImages("@cf/deepseek-ai/deepseek-v4.1-flash-1017", "")).toBe(true);
    expect(acceptsImages("@cf/zai-org/glm-4.7-flash", "")).toBe(false);
    expect(acceptsImages("@cf/thinkingmachines/inkling-2-small", "")).toBe(false);
    expect(acceptsImages("@cf/zai-org/glm-4.7-flash", "@cf/zai-org/glm-4.7-flash")).toBe(true);
  });
});

describe("Chat daily limit across restarts", () => {
  it("counts today's stored calls so a restarted gateway does not hand out a new day", () => {
    let now = Date.parse("2026-12-07T10:00:00Z");
    const limiter = new ChatRateLimiter({ perMinute: 100, perDay: 3 }, () => now);
    limiter.seed([{ workspaceId: "w1", count: 2 }]);
    expect(limiter.take("u1", "w1")).toBeNull();
    expect(limiter.take("u1", "w1")).toBe("per_day");
    expect(limiter.take("u2", "w2")).toBeNull();
    now = Date.parse("2026-12-08T00:00:01Z");
    expect(limiter.take("u1", "w1")).toBeNull();
  });
});
