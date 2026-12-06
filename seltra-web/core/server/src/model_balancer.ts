/**
 * Load balancer for the Seltra model gateway.
 *
 * Workers AI limits each Paid-plan model to 20 requests a minute per account (other text models get
 * 300), and Groq's free tier limits each model separately (requests per minute and per day, tokens per
 * minute and per day). Sending every build to one model therefore caps Seltra at one or two concurrent
 * builds. The balancer spreads work over a pool of models, each with its own budget:
 *
 * - A run is pinned to one model while that model has headroom, so its prompt cache stays warm (a cache
 *   hit on DeepSeek costs 2% of an uncached token) and the agent sees consistent behaviour.
 * - A new run, or a run whose model is saturated or cooling down, goes to the pool member with the most
 *   headroom, in configured preference order on ties.
 * - A 429 puts the model in cooldown for its Retry-After (default 30 s); it is used again afterwards.
 * - A model whose context window cannot hold the prompt is never chosen for it.
 *
 * Counts are in memory per gateway instance (one instance today). With several instances, divide the
 * configured limits by the instance count.
 */
import { modelInfo, parseModelRef } from "./model_catalog.js";

export type PoolMember = {
  ref: string;
  /** Requests per minute this account may send to the model. */
  rpm: number;
  /** Optional requests per UTC day (Groq free tier). */
  rpd?: number;
  /** Optional tokens per minute (Groq free tier). */
  tpm?: number;
  /** Optional tokens per UTC day (Groq free tier). */
  tpd?: number;
};

export type BalancerRequest = {
  /** Stable key for stickiness, normally the run id. Omit for stateless requests such as Chat. */
  stickyKey?: string;
  /** Estimated prompt tokens plus the output reserved for the call. */
  tokens: number;
  /** Prompt tokens that must fit the model's context window. */
  contextNeeded: number;
};

type Usage = { at: number; tokens: number };

const DEFAULT_COOLDOWN_MS = 30_000;
const STICKY_TTL_MS = 45 * 60_000;

/**
 * Parses a pool setting: comma-separated entries of `ref|rpm|rpd|tpm|tpd` (all limits optional). A bare
 * ref takes its limit from the catalogue: 20 RPM for Workers AI Paid-plan models, 300 otherwise.
 * Example: `@cf/deepseek-ai/deepseek-v4.1-flash-1017|20,groq:openai/gpt-oss-20b|30|1000|8000|200000`.
 */
export function parsePool(value: string | undefined, env: NodeJS.ProcessEnv = process.env): PoolMember[] {
  const members: PoolMember[] = [];
  for (const raw of (value ?? "").split(",")) {
    const parts = raw.trim().split("|").map((part) => part.trim());
    const ref = parts[0];
    if (!ref) continue;
    const num = (index: number) => {
      const parsed = Number(parts[index]);
      return parts[index] && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
    };
    const info = modelInfo(ref, env);
    members.push({
      ref,
      rpm: num(1) ?? info?.rpm ?? (info?.paidOnly ? 20 : 300),
      rpd: num(2) ?? info?.rpd,
      tpm: num(3) ?? info?.tpm,
      tpd: num(4) ?? info?.tpd,
    });
  }
  return members.filter((member, index, all) => all.findIndex((other) => other.ref === member.ref) === index);
}

export class ModelBalancer {
  private readonly minute = new Map<string, Usage[]>();
  private readonly day = new Map<string, { day: string; requests: number; tokens: number }>();
  private readonly cooldownUntil = new Map<string, number>();
  private readonly sticky = new Map<string, { ref: string; at: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  private recent(ref: string): Usage[] {
    const cutoff = this.now() - 60_000;
    const list = (this.minute.get(ref) ?? []).filter((usage) => usage.at > cutoff);
    this.minute.set(ref, list);
    return list;
  }

  private daily(ref: string): { requests: number; tokens: number } {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const entry = this.day.get(ref);
    if (!entry || entry.day !== today) return { requests: 0, tokens: 0 };
    return entry;
  }

  /** Fraction of the tightest limit still free for a request of `tokens` (0 = full, below 0 = would exceed). */
  headroom(member: PoolMember, tokens: number): number {
    if ((this.cooldownUntil.get(member.ref) ?? 0) > this.now()) return -1;
    const recent = this.recent(member.ref);
    const daily = this.daily(member.ref);
    const ratios = [(member.rpm - recent.length - 1) / member.rpm];
    if (member.rpd) ratios.push((member.rpd - daily.requests - 1) / member.rpd);
    if (member.tpm) ratios.push((member.tpm - recent.reduce((sum, usage) => sum + usage.tokens, 0) - tokens) / member.tpm);
    if (member.tpd) ratios.push((member.tpd - daily.tokens - tokens) / member.tpd);
    return Math.min(...ratios);
  }

  private fits(member: PoolMember, request: BalancerRequest): boolean {
    const window = modelInfo(member.ref)?.contextWindow;
    // A model cannot take a single request larger than its whole per-minute token budget.
    if (member.tpm && request.tokens > member.tpm) return false;
    return !window || request.contextNeeded < window;
  }

  /**
   * Orders the pool for one request: the run's pinned model first if it still has headroom, then the
   * others by headroom. Members that cannot hold the prompt are left out; members with no headroom go
   * last (they are still tried, because a provider's real limit may be looser than configured).
   */
  order(pool: PoolMember[], request: BalancerRequest): string[] {
    const eligible = pool.filter((member) => this.fits(member, request));
    // `room` (with this request) decides whether a member can take it at all; `used` (before it) decides the
    // band, so one large request on an idle Groq model (5.6k of an 8k/min budget) does not demote it.
    const scored = eligible.map((member, index) => ({
      member,
      index,
      room: this.headroom(member, request.tokens),
      used: this.headroom(member, 0),
    }));
    const pinned = request.stickyKey ? this.sticky.get(request.stickyKey) : undefined;
    const pinnedFresh = pinned && this.now() - pinned.at < STICKY_TTL_MS ? pinned.ref : undefined;
    scored.sort((a, b) => {
      const aPinned = a.member.ref === pinnedFresh && a.room >= 0 ? 1 : 0;
      const bPinned = b.member.ref === pinnedFresh && b.room >= 0 ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      const aOpen = a.room >= 0 ? 1 : 0;
      const bOpen = b.room >= 0 ? 1 : 0;
      if (aOpen !== bOpen) return bOpen - aOpen;
      // Prefer the configured order (cheapest/fastest first) until a model is over half used.
      const aBand = a.used >= 0.5 ? 1 : 0;
      const bBand = b.used >= 0.5 ? 1 : 0;
      if (aBand !== bBand) return bBand - aBand;
      if (aBand === 1) return a.index - b.index;
      return b.room - a.room || a.index - b.index;
    });
    return scored.map((entry) => entry.member.ref);
  }

  /** Counts a request sent to `ref` and pins the run to it. */
  record(ref: string, tokens: number, stickyKey?: string): void {
    const now = this.now();
    this.recent(ref).push({ at: now, tokens });
    const today = new Date(now).toISOString().slice(0, 10);
    const entry = this.day.get(ref);
    if (!entry || entry.day !== today) this.day.set(ref, { day: today, requests: 1, tokens });
    else {
      entry.requests++;
      entry.tokens += tokens;
    }
    if (stickyKey) this.sticky.set(stickyKey, { ref, at: now });
    if (this.sticky.size > 5_000) {
      for (const [key, value] of this.sticky) if (now - value.at > STICKY_TTL_MS) this.sticky.delete(key);
    }
  }

  /** Corrects the token count of the last request once the provider reports real usage. */
  adjustTokens(ref: string, estimated: number, actual: number): void {
    const delta = actual - estimated;
    if (!delta) return;
    const list = this.recent(ref);
    const last = list[list.length - 1];
    if (last) last.tokens = Math.max(0, last.tokens + delta);
    const entry = this.day.get(ref);
    if (entry) entry.tokens = Math.max(0, entry.tokens + delta);
  }

  /** Rests a model after a 429. `retryAfter` is the provider's Retry-After header (seconds or a date). */
  cooldown(ref: string, retryAfter?: string | null): void {
    let ms = DEFAULT_COOLDOWN_MS;
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (Number.isFinite(seconds) && seconds >= 0) ms = Math.min(10 * 60_000, Math.max(1_000, seconds * 1_000));
      else {
        const at = Date.parse(retryAfter);
        if (Number.isFinite(at)) ms = Math.min(10 * 60_000, Math.max(1_000, at - this.now()));
      }
    }
    this.cooldownUntil.set(ref, this.now() + ms);
  }

  snapshot(pool: PoolMember[]): Array<{ ref: string; provider: string; lastMinute: number; rpm: number; today: number; coolingDown: boolean }> {
    return pool.map((member) => ({
      ref: member.ref,
      provider: parseModelRef(member.ref).provider,
      lastMinute: this.recent(member.ref).length,
      rpm: member.rpm,
      today: this.daily(member.ref).requests,
      coolingDown: (this.cooldownUntil.get(member.ref) ?? 0) > this.now(),
    }));
  }
}
