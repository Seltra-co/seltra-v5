/**
 * Waiting line for model calls, so a busy moment makes a merchant wait instead of failing their build.
 *
 * A call waits when the gateway is at its global concurrency limit, when its workspace already has its own
 * share of calls running, or when no model in its pool has room this minute. Waiters are served in arrival
 * order, but one that cannot run yet never blocks the ones behind it. Waiting is visible per workspace so
 * the dashboard can say "models are full, connecting you shortly".
 *
 * In memory per gateway instance, like the balancer: after a restart nothing is owed to anyone, because the
 * callers' connections are gone too and they send again.
 */
export class QueueTimeoutError extends Error {
  constructor() {
    super("Seltra's models stayed busy for too long. Your work is saved; please send that again in a few minutes.");
  }
}

export class QueueAbortedError extends Error {
  constructor() {
    super("The request was cancelled while waiting for a model.");
  }
}

type Waiter = {
  key: string;
  since: number;
  ready: () => boolean;
  grant: () => void;
  fail: (error: Error) => void;
};

export type QueueStatus = { queued: boolean; waitingMs: number; position: number };

export class ModelQueue {
  private readonly waiters: Waiter[] = [];
  private readonly active = new Map<string, number>();
  private total = 0;
  /** Workspaces retrying after every provider refused them: waiting, though they hold a slot. */
  private readonly stalled = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly options: {
      maxActive: number;
      maxPerKey: number;
      pollMs?: number;
      now?: () => number;
    },
  ) {}

  private now() {
    return (this.options.now ?? Date.now)();
  }

  private canRun(key: string, ready: () => boolean) {
    return this.total < this.options.maxActive && (this.active.get(key) ?? 0) < this.options.maxPerKey && ready();
  }

  private take(key: string): () => void {
    this.total++;
    this.active.set(key, (this.active.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.total = Math.max(0, this.total - 1);
      const left = (this.active.get(key) ?? 1) - 1;
      if (left > 0) this.active.set(key, left);
      else this.active.delete(key);
      this.pump();
    };
  }

  /** Grants every waiter that can run now, oldest first. */
  pump(): void {
    for (let index = 0; index < this.waiters.length; ) {
      const waiter = this.waiters[index];
      if (!this.canRun(waiter.key, waiter.ready)) {
        index++;
        continue;
      }
      this.waiters.splice(index, 1);
      waiter.grant();
    }
    if (!this.waiters.length && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /** Resolves with a release function once the call may go ahead. */
  acquire(input: { key: string; ready?: () => boolean; signal?: AbortSignal; maxWaitMs: number; onWait?: () => void }): Promise<() => void> {
    const ready = input.ready ?? (() => true);
    if (input.signal?.aborted) return Promise.reject(new QueueAbortedError());
    // Nobody waiting for the same thing: go straight in.
    if (!this.waiters.some((waiter) => waiter.key === input.key) && this.canRun(input.key, ready))
      return Promise.resolve(this.take(input.key));
    return new Promise((resolve, reject) => {
      const remove = () => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
      };
      const cleanup = () => {
        clearTimeout(deadline);
        input.signal?.removeEventListener("abort", onAbort);
      };
      const waiter: Waiter = {
        key: input.key,
        since: this.now(),
        ready,
        grant: () => {
          cleanup();
          resolve(this.take(input.key));
        },
        fail: (error) => {
          cleanup();
          remove();
          reject(error);
        },
      };
      const onAbort = () => waiter.fail(new QueueAbortedError());
      const deadline = setTimeout(() => waiter.fail(new QueueTimeoutError()), input.maxWaitMs);
      deadline.unref?.();
      input.signal?.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(waiter);
      // Room can open just because a minute passed, with nothing releasing.
      this.timer ??= setInterval(() => this.pump(), this.options.pollMs ?? 500);
      this.timer.unref?.();
      input.onWait?.();
    });
  }

  /** Marks a call that is retrying because providers refused it, until `end` is called. */
  stall(key: string): () => void {
    if (!this.stalled.has(key)) this.stalled.set(key, this.now());
    return () => {
      this.stalled.delete(key);
    };
  }

  status(key: string): QueueStatus {
    const index = this.waiters.findIndex((waiter) => waiter.key === key);
    const since = index >= 0 ? this.waiters[index].since : this.stalled.get(key);
    return since === undefined
      ? { queued: false, waitingMs: 0, position: 0 }
      : { queued: true, waitingMs: Math.max(0, this.now() - since), position: index >= 0 ? index + 1 : 1 };
  }

  snapshot() {
    return { active: this.total, waiting: this.waiters.length, retrying: this.stalled.size };
  }
}
