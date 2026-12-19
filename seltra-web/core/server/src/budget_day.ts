// The model gateway keeps a per-workspace "today" counter in memory. It used to be created once and never reset, so a
// workspace that used the gateway enough between two restarts of the service was refused every model call until the next
// restart, with an error that claimed the limit was daily. A new UTC day starts a fresh counter, and runs that ended a
// day ago are forgotten.

export type DayBucket = { requests: number; tokens: number; startedAt: number };
export type DayBudget<B extends DayBucket = DayBucket> = { day: B; dayKey?: string; runs: Map<string, B> };

const DAY_MS = 24 * 60 * 60 * 1000;

export function utcDayKey(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** Starts a fresh day on the state when the UTC date has changed since it was last used. Returns true if it did. */
export function rollBudgetDay<S extends DayBudget>(state: S, now: number = Date.now()): boolean {
  const today = utcDayKey(now);
  if (state.dayKey === undefined) {
    // First sight of this state: it is as old as its counter says.
    state.dayKey = utcDayKey(state.day.startedAt);
  }
  if (state.dayKey === today) return false;
  state.dayKey = today;
  state.day.requests = 0;
  state.day.tokens = 0;
  state.day.startedAt = now;
  for (const [id, bucket] of state.runs) if (now - bucket.startedAt > DAY_MS) state.runs.delete(id);
  return true;
}

/**
 * The daily cap on estimated input tokens is a safety net. A merchant whose model use is already paid for from credits
 * (and stopped when those run out) is bounded by those credits, so for them the net is much wider and only catches a
 * runaway; everyone else (local sessions, chat) keeps the base cap.
 */
export const CREDIT_METERED_CAP_MULTIPLIER = 10;
export function workspaceDailyTokenCap(baseCap: number, creditMetered: boolean): number {
  return creditMetered ? baseCap * CREDIT_METERED_CAP_MULTIPLIER : baseCap;
}
