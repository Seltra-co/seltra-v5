/**
 * Step 3D: when is a run really finished?
 *
 * A turn that ends is not the same as a build that is done. The model can stop after writing only a
 * plan, a tool loop can end with half the todos open, a preview URL can exist for a scaffold. This
 * module is the single place that turns the evidence the dashboard has into a run state, and it is
 * deliberately free of React so the rules are unit tested.
 *
 * States
 *   running           the turn is still going (no completion signal yet)
 *   awaiting_approval the turn ended on a plan or a question that needs the merchant. NEVER completed.
 *   completed         a build turn that wrote app source, finished its plan and has a verified preview
 *   incomplete        the turn ended cleanly but the work is not finished (open todos or no verified
 *                     preview yet): resumable, and never shown as ready
 *   failed            the turn errored, or ended with nothing built
 *   cancelled         the merchant stopped it
 *
 * Terminal states are monotonic: once a run is completed, failed or cancelled, late or repeated
 * events (reconnects, replays, duplicates) cannot move it anywhere else.
 */

export const TERMINAL_STATES = Object.freeze(['completed', 'failed', 'cancelled'])

/** @param {string | undefined} state */
export function isTerminalState(state) {
  return TERMINAL_STATES.includes(state ?? '')
}

/**
 * @param {{
 *   outcome: string,
 *   awaitingUser?: boolean,
 *   hasBlueprint?: boolean,
 *   approved?: boolean,
 *   hasSource?: boolean,
 *   previewVerified?: boolean,
 *   unfinishedTodos?: number,
 *   error?: string,
 * }} evidence
 * @returns {{ state: 'awaiting_approval' | 'completed' | 'incomplete' | 'failed' | 'cancelled', reason?: string }}
 */
export function decideRunCompletion(evidence) {
  const { outcome, awaitingUser = false, hasBlueprint = false, approved = false, hasSource = false, previewVerified = false, unfinishedTodos = 0, error } = evidence
  if (outcome === 'cancelled' || outcome === 'stopped') return { state: 'cancelled' }
  if (outcome === 'errored') return { state: 'failed', reason: error || 'The build reported an error.' }
  if (outcome !== 'completed') return { state: 'failed', reason: `Unknown run outcome: ${String(outcome)}` }

  // The model stopped to ask a question or to present the plan: the merchant is next, not "done".
  if (awaitingUser) return { state: 'awaiting_approval' }
  if (hasBlueprint && !approved && !hasSource) return { state: 'awaiting_approval' }

  if (!hasSource) return { state: 'failed', reason: error || 'The build ended without writing any app source.' }
  if (unfinishedTodos > 0) return { state: 'incomplete', reason: `${unfinishedTodos} planned ${unfinishedTodos === 1 ? 'step is' : 'steps are'} not finished.` }
  if (!previewVerified) return { state: 'incomplete', reason: 'The preview has not been verified yet.' }
  return { state: 'completed' }
}

/**
 * Applies a decision to the run's current state. Terminal states never change; everything else may
 * only move forward (running -> awaiting_approval -> running -> terminal), never from terminal back.
 *
 * @param {string | undefined} current
 * @param {string} next
 */
export function nextRunState(current, next) {
  if (isTerminalState(current)) return /** @type {string} */ (current)
  return next
}
