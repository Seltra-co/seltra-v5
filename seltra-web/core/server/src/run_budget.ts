import { randomUUID } from "node:crypto";

/**
 * Per-run credit metering.
 *
 * The gateway used to reserve credits with the Backend before every model call and settle after it,
 * two database round trips on the critical path of each step (about 14 s per step against a remote
 * database). Now a run holds ONE budget up front, every call is metered here in memory against that
 * hold with the Backend's own formulas, and the usage is settled ONCE when the run goes quiet or its
 * chat turn ends. Credits are still taken per what was really used: the unused part of the hold is
 * refunded at settlement, and a run can never spend more than it was able to hold.
 */
export type CreditRole = "reasoning" | "default" | "fast" | "vision" | "image";

export type MeteringRates = {
  minCharge: number;
  cachedRate: number;
  weights: Record<CreditRole, number>;
};

export type RunUsageItem = {
  role: CreditRole;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  cachedTokensIn: number;
};

export type RunBudgetBackend = {
  reserveRun(input: {
    reservationId: string;
    tenantId: string;
    workspaceId: string;
    userId: string;
    runId: string;
    requestedCredits: number;
  }): Promise<{ held: number; balance: number; rates: MeteringRates }>;
  settleRun(input: {
    reservationId: string;
    tenantId: string;
    workspaceId: string;
    userId: string;
    items: RunUsageItem[];
  }): Promise<unknown>;
};

export type RunContext = { tenantId: string; workspaceId: string; userId: string; runId: string };

export class RunBudgetError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

type Chunk = {
  reservationId: string;
  held: number;
  committed: number;
  inflight: number;
  rates: MeteringRates;
  items: Map<CreditRole, RunUsageItem>;
  settleAttempts: number;
};

type RunState = {
  ctx: RunContext;
  chunk?: Chunk;
  opening?: Promise<void>;
  timer?: NodeJS.Timeout;
  settling?: Promise<void>;
};

export type Ticket = { run: RunState; chunk: Chunk; role: CreditRole; estimate: number };

const DEFAULT_RATES: MeteringRates = {
  minCharge: 1,
  cachedRate: 0.1,
  weights: { reasoning: 1, default: 1, fast: 1, vision: 1, image: 1 },
};
const MAX_SETTLE_ATTEMPTS = 30;

/** Same rule as the Backend's creditCost/billableInputTokens, per call. */
export function callCost(
  rates: MeteringRates,
  role: CreditRole,
  tokensIn: number,
  tokensOut: number,
  cachedTokensIn = 0,
): number {
  const total = Math.max(0, Math.floor(tokensIn));
  const cached = Math.min(total, Math.max(0, Math.floor(cachedTokensIn)));
  const billable = total - cached + Math.ceil(cached * rates.cachedRate);
  const metered = Math.ceil(((billable + Math.max(0, tokensOut)) / 1000) * (rates.weights[role] ?? 1));
  return Math.max(rates.minCharge, metered);
}

export class RunBudgets {
  private readonly runs = new Map<string, RunState>();

  constructor(
    private readonly deps: {
      backend: RunBudgetBackend;
      requestedCredits: number;
      idleFlushMs?: number;
      turnEndFlushMs?: number;
      sleep?: (ms: number) => Promise<void>;
      log?: (record: Record<string, unknown>) => void;
    },
  ) {}

  private log(record: Record<string, unknown>): void {
    (this.deps.log ?? ((r) => console.info(JSON.stringify(r))))(record);
  }

  private sleep(ms: number): Promise<void> {
    return (this.deps.sleep ?? ((delay) => new Promise((resolve) => setTimeout(resolve, delay))))(ms);
  }

  /** Called before a model call. Resolves with a ticket, or throws 402/503 so the call is not sent. */
  async begin(
    ctx: RunContext,
    call: { role: CreditRole; estimatedTokensIn: number; maxTokensOut: number },
  ): Promise<Ticket> {
    const key = `${ctx.tenantId}:${ctx.runId}`;
    let run = this.runs.get(key);
    if (!run) {
      run = { ctx };
      this.runs.set(key, run);
    }
    if (run.timer) clearTimeout(run.timer);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.ensureChunk(run);
      const chunk = run.chunk!;
      const estimate = callCost(chunk.rates, call.role, call.estimatedTokensIn, call.maxTokensOut);
      if (chunk.committed + estimate <= chunk.held) {
        chunk.committed += estimate;
        chunk.inflight += 1;
        return { run, chunk, role: call.role, estimate };
      }
      if (chunk.committed === 0 && chunk.inflight === 0)
        throw new RunBudgetError(402, "insufficient_credits", "Your Seltra account has insufficient credits for this request.");
      // The hold is used up: settle it (after calls in flight finish) and take a fresh one.
      await this.settleChunk(run, true);
    }
    throw new RunBudgetError(503, "USAGE_RESERVATION_UNAVAILABLE", "Usage could not be reserved, so the model request was not sent. Please retry.");
  }

  /**
   * Preflight: opens (or reuses) the run's credit hold before a metered prompt is accepted, so a merchant with no
   * credits is refused before the sandbox does any work. The first model call of the run then uses this same hold;
   * if none comes, the idle flush settles it with nothing used and the whole hold is returned. Throws whatever the
   * Backend refused with (402 with the merchant-facing message, 409 while an earlier build still holds credits).
   */
  async hold(ctx: RunContext, unusedFlushMs = 120_000): Promise<{ held: number; available: number }> {
    const key = `${ctx.tenantId}:${ctx.runId}`;
    let run = this.runs.get(key);
    if (!run) {
      run = { ctx };
      this.runs.set(key, run);
    }
    await this.ensureChunk(run);
    const chunk = run.chunk!;
    const available = chunk.held - chunk.committed;
    if (available < chunk.rates.minCharge) {
      if (chunk.committed === 0 && chunk.inflight === 0)
        throw new RunBudgetError(402, "insufficient_credits", "Your Seltra account has insufficient credits for this request.");
      // A used-up hold from an earlier turn: begin() takes a fresh one on the next model call.
    }
    if (chunk.inflight === 0) this.schedule(run, unusedFlushMs);
    return { held: chunk.held, available };
  }

  /** Called when a model call finished (successfully or not). Never throws. */
  end(ticket: Ticket, usage: { tokensIn: number; tokensOut: number; cachedTokensIn: number; ok: boolean }): void {
    const { chunk, run } = ticket;
    chunk.inflight = Math.max(0, chunk.inflight - 1);
    if (usage.ok) {
      const cached = Math.min(usage.tokensIn, Math.max(0, Math.floor(usage.cachedTokensIn)));
      const actual = callCost(chunk.rates, ticket.role, usage.tokensIn, usage.tokensOut, cached);
      chunk.committed += actual - ticket.estimate;
      const item = chunk.items.get(ticket.role) ?? { role: ticket.role, calls: 0, tokensIn: 0, tokensOut: 0, cachedTokensIn: 0 };
      item.calls += 1;
      item.tokensIn += Math.max(0, Math.floor(usage.tokensIn));
      item.tokensOut += Math.max(0, Math.floor(usage.tokensOut));
      item.cachedTokensIn += cached;
      chunk.items.set(ticket.role, item);
    } else {
      chunk.committed -= ticket.estimate;
    }
    this.schedule(run, this.deps.idleFlushMs ?? 30_000);
  }

  /** The chat turn ended: settle soon instead of waiting for the idle timer. */
  turnEnded(tenantId: string): void {
    for (const [key, run] of this.runs) if (key.startsWith(`${tenantId}:`)) this.schedule(run, this.deps.turnEndFlushMs ?? 4_000);
  }

  async flushAll(): Promise<void> {
    await Promise.allSettled([...this.runs.values()].map((run) => this.settleChunk(run)));
  }

  private schedule(run: RunState, delayMs: number): void {
    if (run.timer) clearTimeout(run.timer);
    run.timer = setTimeout(() => {
      run.timer = undefined;
      void this.settleChunk(run).catch(() => undefined);
    }, delayMs);
    run.timer.unref?.();
  }

  private async ensureChunk(run: RunState): Promise<void> {
    if (run.chunk) return;
    if (!run.opening) {
      run.opening = (async () => {
        const reservationId = randomUUID();
        const started = Date.now();
        const result = await this.deps.backend.reserveRun({ reservationId, ...run.ctx, requestedCredits: this.deps.requestedCredits });
        run.chunk = { reservationId, held: result.held, committed: 0, inflight: 0, rates: result.rates ?? DEFAULT_RATES, items: new Map(), settleAttempts: 0 };
        this.log({ event: "run_budget_held", run: run.ctx.runId.slice(0, 8), held: result.held, durationMs: Date.now() - started });
      })().finally(() => {
        run.opening = undefined;
      });
    }
    await run.opening;
  }

  /** Settles the current hold once; later calls of the same run get a new hold. Safe to call repeatedly. */
  private async settleChunk(run: RunState, keep = false): Promise<void> {
    if (run.settling) return run.settling;
    const chunk = run.chunk;
    if (!chunk) return;
    run.settling = (async () => {
      for (let waited = 0; chunk.inflight > 0 && waited < 1200; waited += 1) await this.sleep(100);
      const items = [...chunk.items.values()];
      try {
        // The Backend rejects unknown fields, so the run id (only needed to open the hold) is not sent here.
        const { runId: _runId, ...identity } = run.ctx;
        void _runId;
        await this.deps.backend.settleRun({ reservationId: chunk.reservationId, ...identity, items });
        if (run.chunk === chunk) run.chunk = undefined;
        this.log({ event: "run_budget_settled", run: run.ctx.runId.slice(0, 8), calls: items.reduce((n, i) => n + i.calls, 0), held: chunk.held, estimatedCredits: chunk.committed });
        if (!keep && !run.chunk && !run.opening) this.runs.delete(`${run.ctx.tenantId}:${run.ctx.runId}`);
      } catch (error) {
        chunk.settleAttempts += 1;
        this.log({
          event: "usage_settlement_pending",
          reservationId: chunk.reservationId,
          attempts: chunk.settleAttempts,
          message: error instanceof Error ? error.message.slice(0, 160) : "unknown",
        });
        if (chunk.settleAttempts < MAX_SETTLE_ATTEMPTS) this.schedule(run, Math.min(60_000, 5_000 * 2 ** chunk.settleAttempts));
        throw error;
      }
    })().finally(() => {
      run.settling = undefined;
    });
    return run.settling;
  }
}
