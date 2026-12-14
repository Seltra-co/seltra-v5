import { describe, expect, it, vi } from "vitest";
import { InternalModelCalls, loopbackComplete } from "./internal_model_calls.js";

describe("InternalModelCalls", () => {
  it("a token works once and only for the claims it was minted for", () => {
    const calls = new InternalModelCalls<{ sub: string }>();
    const token = calls.mint({ sub: "merchant-1" });
    expect(token).toMatch(/^sic_[A-Za-z0-9_-]{40,}$/);
    expect(calls.take(token)).toEqual({ sub: "merchant-1" });
    expect(calls.take(token)).toBeUndefined();
  });

  it("expires, ignores other token shapes, and sweeps old entries", () => {
    let now = 1_000;
    const calls = new InternalModelCalls<string>(100, () => now);
    const token = calls.mint("a");
    now = 1_200;
    expect(calls.take(token)).toBeUndefined();
    expect(calls.take("model-token-of-a-sandbox")).toBeUndefined();
    calls.mint("b");
    now = 1_400;
    calls.mint("c");
    expect(calls.size).toBe(1);
  });
});

describe("loopbackComplete", () => {
  it("sends one non-streaming planner call with a fresh token and run id, and returns the text", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"directions":[]}' } }] }), { status: 200 }));
    const mint = vi.fn(() => "sic_token");
    const complete = loopbackComplete({ baseUrl: "http://127.0.0.1:8080/", mint, runId: "plan-directions-1", fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await complete([{ role: "user", content: "hi" }], { maxTokens: 900 })).toBe('{"directions":[]}');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8080/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sic_token");
    expect((init.headers as Record<string, string>)["x-seltra-run-id"]).toBe("plan-directions-1");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: "seltra-planner", max_tokens: 900, stream: false });
  });

  it("passes the gateway's refusal through (for example insufficient credits)", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { code: "insufficient_credits", message: "Your Seltra account has insufficient credits." } }), { status: 402 }));
    const complete = loopbackComplete({ baseUrl: "http://x", mint: () => "sic_t", runId: "r", fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(complete([], { maxTokens: 10 })).rejects.toMatchObject({ status: 402, code: "insufficient_credits" });
  });
});

describe("loopbackComplete with reasoning models", () => {
  const reply = (message: Record<string, unknown>, finish = "stop") =>
    vi.fn(async () => new Response(JSON.stringify({ choices: [{ finish_reason: finish, message }] }), { status: 200 })) as unknown as typeof fetch;
  it("uses the answer, else JSON left in the reasoning, else nothing", async () => {
    const make = (fetchImpl: typeof fetch) => loopbackComplete({ baseUrl: "http://x", mint: () => "t", runId: "r", fetchImpl });
    expect(await make(reply({ content: '{"a":1}', reasoning_content: "thinking" }))([], { maxTokens: 10 })).toBe('{"a":1}');
    expect(await make(reply({ content: null, reasoning_content: 'so: {"directions":[]}' }, "length"))([], { maxTokens: 10 })).toBe('so: {"directions":[]}');
    expect(await make(reply({ content: "", reasoning_content: "still thinking" }, "length"))([], { maxTokens: 10 })).toBe("");
  });
});
