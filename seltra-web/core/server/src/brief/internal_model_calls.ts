import { randomBytes } from "node:crypto";

/**
 * Single-use, short-lived model tokens for calls the gateway makes itself on a merchant's behalf (for example
 * Plan design directions), so they go through the same /v1/chat/completions path as the workspace runtime:
 * the same model balancer, queue, budgets and credit metering, without needing a sandbox.
 */
export class InternalModelCalls<Claims> {
  private readonly tokens = new Map<string, { claims: Claims; expiresAt: number }>();

  constructor(
    private readonly ttlMs = 120_000,
    private readonly now: () => number = Date.now,
  ) {}

  mint(claims: Claims): string {
    this.sweep();
    const token = "sic_" + randomBytes(32).toString("base64url");
    this.tokens.set(token, { claims, expiresAt: this.now() + this.ttlMs });
    return token;
  }

  /** The claims for a token, once: a token cannot be replayed. */
  take(token: string): Claims | undefined {
    if (!token.startsWith("sic_")) return undefined;
    const entry = this.tokens.get(token);
    this.tokens.delete(token);
    return entry && entry.expiresAt > this.now() ? entry.claims : undefined;
  }

  get size(): number {
    return this.tokens.size;
  }

  private sweep() {
    const now = this.now();
    for (const [token, entry] of this.tokens) if (entry.expiresAt <= now) this.tokens.delete(token);
  }
}

/** A `Complete` that sends one non-streaming chat completion to the gateway's own model endpoint. */
export function loopbackComplete(input: {
  baseUrl: string;
  mint: () => string;
  runId: string;
  model?: string;
  fetchImpl?: typeof fetch;
}) {
  const fetchImpl = input.fetchImpl ?? fetch;
  return async (messages: Array<{ role: "system" | "user"; content: string }>, options: { maxTokens: number }): Promise<string> => {
    const response = await fetchImpl(`${input.baseUrl.replace(/\/+$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${input.mint()}`, "content-type": "application/json", "x-seltra-run-id": input.runId },
      body: JSON.stringify({ model: input.model ?? "seltra-planner", messages, max_tokens: options.maxTokens, temperature: 0.8, stream: false }),
      signal: AbortSignal.timeout(90_000),
    });
    const body = (await response.json().catch(() => ({}))) as {
      choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } }>;
      error?: { code?: string; message?: string };
    };
    if (!response.ok) {
      throw Object.assign(new Error(body.error?.message ?? "The design model is unavailable right now."), {
        status: response.status,
        code: body.error?.code ?? "MODEL_UNAVAILABLE",
      });
    }
    const choice = body.choices?.[0];
    const content = typeof choice?.message?.content === "string" ? choice.message.content : "";
    if (content.trim()) return content;
    // A reasoning model that ran out of room can leave the answer only in its reasoning; use it when it holds JSON.
    const reasoning = [choice?.message?.reasoning_content, choice?.message?.reasoning].find((r): r is string => typeof r === "string" && /[{[]/.test(r));
    if (reasoning) return reasoning;
    const finish = typeof choice?.finish_reason === "string" ? choice.finish_reason : "unknown";
    console.info(JSON.stringify({ event: "internal_model_empty_reply", runId: input.runId, finish }));
    return "";
  };
}
