// What a startup model check is allowed to do. A provider's bad moment (timeout, over capacity, an empty reply)
// must never stop Core from starting: the gateway falls back between models at runtime. Only a mistake that
// waiting cannot fix (wrong key, wrong account, a model that does not exist) stops it.

const PERMANENT = new Set([400, 401, 403, 404, 405, 410, 422]);

export const isPermanentStatus = (status) => PERMANENT.has(status);

const answered = (result) =>
  result.status === "N/A" ||
  (result.status >= 200 && result.status < 300 && result.streams);

/** "ok", "broken" (a configuration mistake) or "temporary" (worth retrying, never fatal). */
export function classifyProbe(row) {
  if (answered(row.compat) && answered(row.run)) return "ok";
  return isPermanentStatus(row.compat.status) ||
    isPermanentStatus(row.run.status)
    ? "broken"
    : "temporary";
}

export const RETRY_DELAYS_MS = [3_000, 8_000];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs the check again while it keeps coming back temporary, and returns the last result. */
export async function retryTemporary(
  check,
  isTemporary,
  { delays = RETRY_DELAYS_MS, sleep = wait, onRetry } = {},
) {
  let result = await check();
  for (const delay of delays) {
    if (!isTemporary(result)) break;
    onRetry?.(result, delay);
    await sleep(delay);
    result = await check();
  }
  return result;
}
