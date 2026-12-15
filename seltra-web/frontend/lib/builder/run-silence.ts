/**
 * A live run keeps writing events (heartbeats at least every few tens of seconds).
 * When the dashboard restores a project whose stored run is still non-terminal but
 * has been silent for this long, the worker that owned it is gone (for example the
 * stack was restarted at the end of a build), so it must not be shown as "Working".
 */
export const SILENT_RUN_THRESHOLD_MS = 180_000

export function silentRunMs(events: ReadonlyArray<{ ts?: string }> | undefined, now: number = Date.now()): number {
  let latest = 0
  for (const event of events ?? []) {
    const at = event.ts ? Date.parse(event.ts) : 0
    if (Number.isFinite(at) && at > latest) latest = at
  }
  return latest ? Math.max(0, now - latest) : 0
}

/**
 * When the latest agent turn on a run ended, or undefined while it is still going. A follow-up message can continue
 * the same run, so a run.worker.completed from an earlier turn must not end the one in progress.
 */
export function latestTurnFinishedAt(events: ReadonlyArray<{ type?: string; ts?: string }> | undefined): string | undefined {
  let finishedAt: string | undefined
  for (const event of events ?? []) {
    if (event.type === 'run.started') finishedAt = undefined
    else if (event.type === 'run.worker.completed') finishedAt = event.ts
  }
  return finishedAt
}

export function isRunSilent(
  state: string,
  events: ReadonlyArray<{ ts?: string }> | undefined,
  now: number = Date.now(),
  thresholdMs: number = SILENT_RUN_THRESHOLD_MS,
): boolean {
  if (state === 'completed' || state === 'waiting_for_user') return false
  return silentRunMs(events, now) > thresholdMs
}
