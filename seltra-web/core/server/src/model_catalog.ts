/**
 * Provider-neutral model catalogue for the Seltra model gateway.
 *
 * Model references in configuration are either a bare Workers AI ID (`@cf/...`, kept for backwards
 * compatibility) or `<provider>:<model>` (for example `groq:openai/gpt-oss-20b`). Prices are USD per
 * million tokens from the providers' public pricing pages (read 2026-12-05; see
 * docs/AI/MODEL-ROUTING-AND-COST-CONTROLS.md). They are used for cost accounting, spend ceilings and the
 * fallback price guard, never to bill merchants directly. Override any entry with MODEL_PRICE_OVERRIDES
 * (JSON: {"<ref>": {"in": 0.3, "cachedIn": 0.006, "out": 1.2}}) when a provider changes its prices.
 */
export type ProviderId = "cloudflare" | "groq" | "gemini" | "openrouter";

export const PROVIDERS: ProviderId[] = ["cloudflare", "groq", "gemini", "openrouter"];

export type ModelPrice = { in: number; cachedIn?: number; out: number };

export type ModelInfo = {
  price: ModelPrice;
  /** Real context window of the provider model, in tokens. */
  contextWindow?: number;
  /** Workers AI models that need a paid billing method; limited to 20 RPM per account on standard billing. */
  paidOnly?: boolean;
  /** Date the provider retired the model; requests fail after it. */
  retiredOn?: string;
  /** Account limits used by the load balancer (model_balancer.ts) when the pool setting gives none. */
  rpm?: number;
  rpd?: number;
  tpm?: number;
  tpd?: number;
};

// Groq free tier, per model (read from the x-ratelimit headers of this account on 2026-12-05).
const GROQ_FREE = { rpm: 30, rpd: 1_000, tpm: 8_000, tpd: 200_000 };

const CATALOG: Record<string, ModelInfo> = {
  // Workers AI (https://developers.cloudflare.com/workers-ai/platform/pricing/)
  "cloudflare:@cf/deepseek-ai/deepseek-v4.1-flash-1017": { price: { in: 0.3, cachedIn: 0.006, out: 1.2 }, contextWindow: 1_000_000, paidOnly: true },
  "cloudflare:@cf/zai-org/glm-5.3": { price: { in: 1.4, cachedIn: 0.26, out: 4.4 }, contextWindow: 1_000_000, paidOnly: true },
  "cloudflare:@cf/thinkingmachines/inkling-2-small": { price: { in: 0.3, cachedIn: 0.1, out: 1.0 }, contextWindow: 1_048_576, paidOnly: true },
  "cloudflare:@cf/zai-org/glm-4.7-flash": { price: { in: 0.0605, out: 0.4 }, contextWindow: 131_072 },
  "cloudflare:@cf/google/gemma-4-26b-a4b-it": { price: { in: 0.1, cachedIn: 0.05, out: 0.3 }, contextWindow: 256_000 },
  "cloudflare:@cf/mistralai/mistral-small-3.1-24b-instruct": { price: { in: 0.351, out: 0.555 }, contextWindow: 128_000 },
  "cloudflare:@cf/qwen/qwen3.8-27b": { price: { in: 0.45, cachedIn: 0.05, out: 3.2 }, contextWindow: 262_144 },
  "cloudflare:@cf/meta/llama-4-scout-17b-16e-instruct": { price: { in: 0.27, out: 0.85 } },
  "cloudflare:@cf/openai/gpt-oss-120b": { price: { in: 0.35, out: 0.75 }, contextWindow: 128_000 },
  "cloudflare:@cf/openai/gpt-oss-20b": { price: { in: 0.2, out: 0.3 }, contextWindow: 128_000 },
  "cloudflare:@cf/moondream/moondream3.1-9B-A2B": { price: { in: 0.3, out: 1.0 } },
  // Retired by Cloudflare on 2026-11-20 (changelog 2026-11-05-planned-model-deprecations). Kept so a stale
  // configuration is reported clearly instead of failing as an unknown model.
  "cloudflare:@cf/zai-org/glm-5.3-flash": { price: { in: 0.15, cachedIn: 0.03, out: 0.5 }, retiredOn: "2026-11-20" },
  "cloudflare:@cf/moonshotai/kimi-k2.7-code": { price: { in: 0.6, out: 2.5 }, contextWindow: 262_144, retiredOn: "2026-11-20" },
  "cloudflare:@cf/deepseek-ai/deepseek-r1-distill-qwen-32b": { price: { in: 0.5, out: 4.88 }, contextWindow: 80_000, retiredOn: "2026-11-20" },
  "cloudflare:@cf/stabilityai/stable-diffusion-xl-base-1.0": { price: { in: 0, out: 0 }, retiredOn: "2026-11-20" },
  "cloudflare:@cf/qwen/qwen2.5-coder-32b-instruct": { price: { in: 0.66, out: 1.0 }, contextWindow: 32_768 },
  // Groq (https://console.groq.com/docs/models). Cached input is billed at 50% on gpt-oss models.
  // List prices; on the free tier Groq bills nothing, so set GROQ_MONTHLY_BUDGET_USD=0 while free.
  "groq:openai/gpt-oss-20b": { price: { in: 0.17, cachedIn: 0.085, out: 0.36 }, contextWindow: 131_072, ...GROQ_FREE },
  "groq:openai/gpt-oss-120b": { price: { in: 0.33, cachedIn: 0.165, out: 0.71 }, contextWindow: 131_072, ...GROQ_FREE },
  "groq:qwen/qwen3.8-27b": { price: { in: 0.8, out: 4.0 }, contextWindow: 131_072, ...GROQ_FREE },
};

export type ModelRef = { provider: ProviderId; model: string; key: string };

export function parseModelRef(ref: string): ModelRef {
  const trimmed = ref.trim();
  const match = /^(cloudflare|groq|gemini|openrouter):(.+)$/.exec(trimmed);
  if (match) return { provider: match[1] as ProviderId, model: match[2], key: `${match[1]}:${match[2]}` };
  return { provider: "cloudflare", model: trimmed, key: `cloudflare:${trimmed}` };
}

function overrides(env: NodeJS.ProcessEnv): Record<string, Partial<ModelPrice>> {
  try {
    const parsed = JSON.parse(env.MODEL_PRICE_OVERRIDES ?? "{}") as Record<string, Partial<ModelPrice>>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function modelInfo(ref: string, env: NodeJS.ProcessEnv = process.env): ModelInfo | undefined {
  const { key, model } = parseModelRef(ref);
  // OpenRouter's ":free" variants and Gemini's free tier cost nothing; their limits are set in the pool.
  // Groq (GROQ_TIER, default free) and Gemini (GEMINI_TIER) cost nothing until their tier is "paid".
  const freeVariant =
    /^openrouter:.+:free$/.test(key) ||
    (key.startsWith("gemini:") && env.GEMINI_TIER !== "paid") ||
    (key.startsWith("groq:") && env.GROQ_TIER !== "paid");
  const known = CATALOG[key];
  const base = freeVariant ? { ...(known ?? {}), price: { in: 0, out: 0 } } : known;
  const override = overrides(env)[key] ?? overrides(env)[model];
  if (!base && !override) return undefined;
  const price = { ...(base?.price ?? { in: 0, out: 0 }), ...(override ?? {}) } as ModelPrice;
  return { ...(base ?? {}), price };
}

/** True cost in USD of one model call at list price, even while a credit or free allocation covers it. */
export function callCostUsd(ref: string, tokensIn: number, cachedTokensIn: number, tokensOut: number, env: NodeJS.ProcessEnv = process.env): number {
  const info = modelInfo(ref, env);
  if (!info) return 0;
  const total = Math.max(0, tokensIn);
  const cached = Math.min(total, Math.max(0, cachedTokensIn));
  const cachedPrice = info.price.cachedIn ?? info.price.in;
  return ((total - cached) * info.price.in + cached * cachedPrice + Math.max(0, tokensOut) * info.price.out) / 1_000_000;
}

/**
 * Cost of a typical agent call: 1M input tokens of which `cacheShare` are served from the prompt
 * cache, plus 25k output tokens (the 40:1 input:output mix measured on Seltra builds in Nov 2026,
 * 93% cache hits). Comparing list prices alone hides that cached input dominates agent cost.
 */
export function typicalCallCost(info: ModelInfo, cacheShare = 0.9): number {
  const cachedPrice = info.price.cachedIn ?? info.price.in;
  return cacheShare * cachedPrice + (1 - cacheShare) * info.price.in + 0.025 * info.price.out;
}

/**
 * Drops fallbacks whose typical call costs more than `maxRatio` times the primary's. Unpriced and
 * retired fallbacks are dropped too: the gateway never silently routes to a model whose cost it cannot
 * account for. With the default ratio of 1 a fallback may never be dearer; an owner who prefers
 * availability over cost sets MODEL_FALLBACK_MAX_PRICE_RATIO explicitly, and each fallback is logged
 * with its cost.
 */
export function affordableFallbacks(primary: string, fallbacks: string[], maxRatio: number, env: NodeJS.ProcessEnv = process.env): { allowed: string[]; dropped: string[] } {
  // Compare against the primary's list price: a free-tier primary would otherwise rule out every fallback.
  const base = modelInfo(primary, { ...env, GROQ_TIER: "paid", GEMINI_TIER: "paid" });
  const allowed: string[] = [];
  const dropped: string[] = [];
  const baseCost = base ? typicalCallCost(base) : 0;
  for (const candidate of fallbacks) {
    const info = modelInfo(candidate, env);
    const ok = Boolean(base && info && !info.retiredOn && typicalCallCost(info) <= baseCost * maxRatio + 1e-9);
    (ok ? allowed : dropped).push(candidate);
  }
  return { allowed, dropped };
}

/** Image parts are billed by the provider at roughly this many tokens, not by the size of their base64 data. */
export const IMAGE_PART_TOKENS = 1_600;

/**
 * Estimates prompt tokens from message text. The previous estimate divided the length of the whole
 * JSON body by four, so one inlined screenshot (a ~1 MB base64 data URL) counted as ~330k tokens and
 * the gateway rejected the request as "Prompt too long" even though the model would have billed it as
 * about 1.6k tokens. Text is counted at ~3.5 characters per token (code-heavy prompts tokenise denser
 * than prose), plus a small overhead per message and tool call.
 */
export function estimatePromptTokens(messages: unknown, tools?: unknown): number {
  let chars = 0;
  let fixed = 0;
  const visit = (value: unknown, key?: string): void => {
    if (value == null) return;
    if (typeof value === "string") {
      if (/^data:[a-z]+\/[a-z0-9.+-]+;base64,/i.test(value)) {
        fixed += IMAGE_PART_TOKENS;
        return;
      }
      chars += value.length;
      return;
    }
    if (typeof value === "number" || typeof value === "boolean") {
      chars += String(value).length;
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value === "object") {
      const record = value as Record<string, unknown>;
      if (record.type === "image_url" || record.type === "image" || record.type === "input_image") {
        fixed += IMAGE_PART_TOKENS;
        return;
      }
      if (key === undefined || key === "content" || key === "tool_calls" || key === "function" || key === "parameters" || key === "properties") fixed += 4;
      for (const [childKey, child] of Object.entries(record)) {
        chars += childKey.length;
        visit(child, childKey);
      }
    }
  };
  visit(messages);
  if (tools) visit(tools);
  return Math.ceil(chars / 3.5) + fixed;
}

/**
 * Models checked on 2026-12-06 to read image input on Workers AI (asked the colour of a test image). GLM 4.7
 * Flash refuses images (400 "not a multimodal model") and Inkling 2 Small answers without seeing them, so a
 * request that carries an image is never sent to either. Extend with MODEL_IMAGE_INPUT_EXTRA (comma list).
 */
const IMAGE_INPUT_MODELS = new Set([
  "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
  "@cf/meta/llama-4-scout-17b-16e-instruct",
  // Probed 2026-12-07 (two colour images and a tool call each): all three see and call tools.
  "@cf/google/gemma-4-26b-a4b-it",
  "@cf/qwen/qwen3.8-27b",
  "@cf/mistralai/mistral-small-3.1-24b-instruct",
]);

export function acceptsImages(model: string, extra = process.env.MODEL_IMAGE_INPUT_EXTRA ?? ""): boolean {
  return IMAGE_INPUT_MODELS.has(model) || extra.split(",").map((item) => item.trim()).includes(model);
}

/** True when any message carries an image part. */
export function hasImageInput(messages: unknown): boolean {
  if (Array.isArray(messages)) return messages.some(hasImageInput);
  if (!messages || typeof messages !== "object") return false;
  const record = messages as Record<string, unknown>;
  if (record.type === "image_url" || record.type === "image" || record.type === "input_image") return true;
  return Array.isArray(record.content) ? record.content.some(hasImageInput) : false;
}

export type SpendRecord = { provider: ProviderId; usd: number };

/**
 * Month-to-date spend per provider with a hard ceiling and early alerts. The total is rebuilt from the
 * persisted usage events (so restarts and several gateway instances converge) and incremented in memory
 * between refreshes. A provider over its ceiling is skipped by routing; if no candidate is left the
 * request fails with 503 instead of overspending.
 */
export class ProviderSpendGuard {
  private monthKey = "";
  private persisted = new Map<ProviderId, number>();
  private local = new Map<ProviderId, number>();
  private alerted = new Set<string>();

  constructor(
    private readonly deps: {
      budgets: Partial<Record<ProviderId, number>>;
      alertRatios: number[];
      loadMonthToDate?: (since: Date) => Promise<SpendRecord[]>;
      alert?: (record: Record<string, unknown>) => void;
      now?: () => Date;
    },
  ) {}

  private currentMonth(): { key: string; start: Date } {
    const now = (this.deps.now ?? (() => new Date()))();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return { key: start.toISOString().slice(0, 7), start };
  }

  private rollMonth(): Date {
    const { key, start } = this.currentMonth();
    if (key !== this.monthKey) {
      this.monthKey = key;
      this.persisted.clear();
      this.local.clear();
      this.alerted.clear();
    }
    return start;
  }

  async refresh(): Promise<void> {
    const start = this.rollMonth();
    if (!this.deps.loadMonthToDate) return;
    const rows = await this.deps.loadMonthToDate(start);
    const totals = new Map<ProviderId, number>();
    for (const row of rows) totals.set(row.provider, (totals.get(row.provider) ?? 0) + row.usd);
    this.persisted = totals;
    this.local.clear();
  }

  spent(provider: ProviderId): number {
    this.rollMonth();
    return (this.persisted.get(provider) ?? 0) + (this.local.get(provider) ?? 0);
  }

  budget(provider: ProviderId): number | undefined {
    const value = this.deps.budgets[provider];
    return typeof value === "number" && value > 0 ? value : undefined;
  }

  allows(provider: ProviderId): boolean {
    const budget = this.budget(provider);
    return budget === undefined || this.spent(provider) < budget;
  }

  record(provider: ProviderId, usd: number): void {
    if (!(usd > 0)) return;
    this.rollMonth();
    this.local.set(provider, (this.local.get(provider) ?? 0) + usd);
    const budget = this.budget(provider);
    if (budget === undefined) return;
    const spent = this.spent(provider);
    for (const ratio of [...this.deps.alertRatios, 1].sort((a, b) => a - b)) {
      const id = `${this.monthKey}:${provider}:${ratio}`;
      if (spent >= budget * ratio && !this.alerted.has(id)) {
        this.alerted.add(id);
        (this.deps.alert ?? ((r) => console.warn(JSON.stringify(r))))({
          event: ratio >= 1 ? "provider_budget_exhausted" : "provider_budget_alert",
          provider,
          month: this.monthKey,
          spentUsd: Number(spent.toFixed(4)),
          budgetUsd: budget,
          ratio,
        });
      }
    }
  }

  snapshot(): Record<string, { spentUsd: number; budgetUsd?: number }> {
    const out: Record<string, { spentUsd: number; budgetUsd?: number }> = {};
    for (const provider of PROVIDERS) out[provider] = { spentUsd: Number(this.spent(provider).toFixed(4)), budgetUsd: this.budget(provider) };
    return out;
  }
}

/** Sliding-window per-user limiter for the free Chat route (in-memory, per gateway instance). */
export class ChatRateLimiter {
  private readonly minute = new Map<string, number[]>();
  private readonly day = new Map<string, { day: string; count: number }>();

  constructor(private readonly limits: { perMinute: number; perDay: number }, private readonly now: () => number = Date.now) {}

  /** Today's calls per workspace before this process started, so a restart does not hand out a new day. */
  private seeded: { day: string; counts: Map<string, number> } = { day: "", counts: new Map() };

  seed(rows: Array<{ workspaceId: string; count: number }>): void {
    this.seeded = {
      day: new Date(this.now()).toISOString().slice(0, 10),
      counts: new Map(rows.map((row) => [row.workspaceId, row.count])),
    };
  }

  /** Returns null when allowed (and counts the request), or the reason it was refused. */
  take(userId: string, workspaceId?: string): "per_minute" | "per_day" | null {
    const now = this.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const daily = this.day.get(userId);
    const carried = workspaceId && this.seeded.day === today ? (this.seeded.counts.get(workspaceId) ?? 0) : 0;
    const dayCount = daily && daily.day === today ? daily.count : carried;
    if (dayCount >= this.limits.perDay) return "per_day";
    const recent = (this.minute.get(userId) ?? []).filter((at) => now - at < 60_000);
    if (recent.length >= this.limits.perMinute) {
      this.minute.set(userId, recent);
      return "per_minute";
    }
    recent.push(now);
    this.minute.set(userId, recent);
    this.day.set(userId, { day: today, count: dayCount + 1 });
    return null;
  }
}

/**
 * Message fields a provider rejects. Workers AI gpt-oss returns `reasoning_content` on assistant messages and
 * the agent sends it back on the next step; Groq answers that with HTTP 400 ("property 'reasoning_content' is
 * unsupported"), which pushed every Chat follow-up step off Groq. Reasoning is not needed on later turns.
 */
export function messagesForProvider(provider: ProviderId, messages: unknown): unknown {
  if (provider !== "groq" || !Array.isArray(messages)) return messages;
  return messages.map((message) => {
    if (!message || typeof message !== "object" || !("reasoning_content" in message || "reasoning" in message)) return message;
    const { reasoning_content: _content, reasoning: _reasoning, ...rest } = message as Record<string, unknown>;
    return rest;
  });
}
