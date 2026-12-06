import { describe, expect, it } from "vitest";
import { ModelBalancer, parsePool } from "./model_balancer.js";

const DEEPSEEK = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
const INKLING = "@cf/thinkingmachines/inkling-2-small";
const GLM_FLASH = "@cf/zai-org/glm-4.7-flash";

function clock(start = Date.UTC(2026, 11, 5, 12)) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe("parsePool", () => {
  it("takes limits from the catalogue: 20 RPM for Paid-plan models, 300 otherwise, Groq free limits", () => {
    const pool = parsePool(`${DEEPSEEK},${GLM_FLASH},groq:openai/gpt-oss-20b`);
    expect(pool.map((m) => m.rpm)).toEqual([20, 300, 30]);
    expect(pool[2]).toMatchObject({ rpd: 1_000, tpm: 8_000, tpd: 200_000 });
  });

  it("reads explicit limits and drops duplicates and blanks", () => {
    const pool = parsePool(`${DEEPSEEK}|50, ,${DEEPSEEK},openrouter:x/y:free|20|50`);
    expect(pool).toEqual([
      { ref: DEEPSEEK, rpm: 50, rpd: undefined, tpm: undefined, tpd: undefined },
      { ref: "openrouter:x/y:free", rpm: 20, rpd: 50, tpm: undefined, tpd: undefined },
    ]);
  });
});

describe("ModelBalancer", () => {
  const pool = parsePool(`${DEEPSEEK},${INKLING},${GLM_FLASH}`);
  const request = { tokens: 50_000, contextNeeded: 50_000 };

  it("keeps the configured order while the first model has room", () => {
    const balancer = new ModelBalancer(clock().now);
    expect(balancer.order(pool, request)).toEqual([DEEPSEEK, INKLING, GLM_FLASH]);
  });

  it("pins a run to its model so the prompt cache stays warm", () => {
    const time = clock();
    const balancer = new ModelBalancer(time.now);
    balancer.record(INKLING, 1_000, "run-a");
    expect(balancer.order(pool, { ...request, stickyKey: "run-a" })[0]).toBe(INKLING);
    expect(balancer.order(pool, { ...request, stickyKey: "run-b" })[0]).toBe(DEEPSEEK);
  });

  it("moves new runs off a model that is past half its per-minute limit", () => {
    const balancer = new ModelBalancer(clock().now);
    for (let i = 0; i < 11; i++) balancer.record(DEEPSEEK, 1_000, "busy");
    expect(balancer.order(pool, { ...request, stickyKey: "new" })[0]).toBe(INKLING);
  });

  it("moves a pinned run once its model is full, and frees it after a minute", () => {
    const time = clock();
    const balancer = new ModelBalancer(time.now);
    for (let i = 0; i < 20; i++) balancer.record(DEEPSEEK, 1_000, "run-a");
    const order = balancer.order(pool, { ...request, stickyKey: "run-a" });
    expect(order[0]).not.toBe(DEEPSEEK);
    expect(order.at(-1)).toBe(DEEPSEEK);
    time.advance(61_000);
    expect(balancer.order(pool, { ...request, stickyKey: "run-a" })[0]).toBe(DEEPSEEK);
  });

  it("rests a model after a 429 for its Retry-After", () => {
    const time = clock();
    const balancer = new ModelBalancer(time.now);
    balancer.cooldown(DEEPSEEK, "5");
    expect(balancer.order(pool, request)[0]).toBe(INKLING);
    time.advance(5_001);
    expect(balancer.order(pool, request)[0]).toBe(DEEPSEEK);
  });

  it("never picks a model whose context or per-minute token budget cannot hold the prompt", () => {
    const balancer = new ModelBalancer(clock().now);
    const big = { tokens: 200_000, contextNeeded: 200_000 };
    expect(balancer.order(pool, big)).toEqual([DEEPSEEK, INKLING]);
    const chat = parsePool("groq:openai/gpt-oss-20b,@cf/openai/gpt-oss-20b");
    expect(balancer.order(chat, { tokens: 9_000, contextNeeded: 8_000 })).toEqual(["@cf/openai/gpt-oss-20b"]);
  });

  it("spreads Chat over Groq models by their token budgets, then over Workers AI", () => {
    const balancer = new ModelBalancer(clock().now);
    const chat = parsePool("groq:openai/gpt-oss-20b,groq:openai/gpt-oss-120b,@cf/zai-org/glm-4.7-flash");
    balancer.record("groq:openai/gpt-oss-20b", 6_000);
    expect(balancer.order(chat, { tokens: 3_000, contextNeeded: 2_500 })[0]).toBe("groq:openai/gpt-oss-120b");
    balancer.record("groq:openai/gpt-oss-120b", 6_000);
    expect(balancer.order(chat, { tokens: 3_000, contextNeeded: 2_500 })[0]).toBe("@cf/zai-org/glm-4.7-flash");
  });

  it("keeps an idle Groq model first for a request larger than half its token budget", () => {
    // A Chat turn reserves about 5.6k of Groq's 8k/min. The model is idle, so it keeps its configured place.
    const balancer = new ModelBalancer(clock().now);
    const chat = parsePool("groq:openai/gpt-oss-20b,groq:openai/gpt-oss-120b,@cf/openai/gpt-oss-20b");
    expect(balancer.order(chat, { tokens: 5_634, contextNeeded: 5_100 })).toEqual([
      "groq:openai/gpt-oss-20b",
      "groq:openai/gpt-oss-120b",
      "@cf/openai/gpt-oss-20b",
    ]);
    // Once it has taken one such request this minute, the next one goes to the other Groq model.
    balancer.record("groq:openai/gpt-oss-20b", 5_634);
    expect(balancer.order(chat, { tokens: 5_634, contextNeeded: 5_100 })[0]).toBe("groq:openai/gpt-oss-120b");
  });

  it("respects a daily request allowance", () => {
    const time = clock();
    const balancer = new ModelBalancer(time.now);
    const chat = parsePool("openrouter:a/b:free|20|2,@cf/openai/gpt-oss-20b");
    balancer.record("openrouter:a/b:free", 10);
    time.advance(120_000);
    balancer.record("openrouter:a/b:free", 10);
    time.advance(120_000);
    expect(balancer.order(chat, { tokens: 100, contextNeeded: 100 })[0]).toBe("@cf/openai/gpt-oss-20b");
  });

  it("frees Groq budget for cached input once the real usage is known", () => {
    const balancer = new ModelBalancer(clock().now);
    const groq = parsePool("groq:openai/gpt-oss-20b");
    const request = { tokens: 6_000, contextNeeded: 5_000 };
    balancer.record("groq:openai/gpt-oss-20b", 6_000);
    // Without the correction a second 6k request in the same minute would be over the 8k budget.
    expect(balancer.headroom(groq[0], request.tokens)).toBeLessThan(0);
    // The provider reported 5k input of which 4.5k was cached, plus 200 output: 700 counted.
    balancer.adjustTokens("groq:openai/gpt-oss-20b", 6_000, 700);
    expect(balancer.headroom(groq[0], request.tokens)).toBeGreaterThanOrEqual(0);
  });
});
