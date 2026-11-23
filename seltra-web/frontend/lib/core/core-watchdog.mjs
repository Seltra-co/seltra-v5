export const CORE_NO_RESPONSE_IDLE_MS = 20_000
export const CORE_NO_RESPONSE_DEFAULT_HARD_CAP_MS = 120_000

export function shouldArmCoreWatchdog({ sending, workflowRunId, acceptedRunId }) {
  return Boolean(
    sending && workflowRunId && acceptedRunId && acceptedRunId === workflowRunId,
  )
}

export function getCoreWatchdogDecision({
  now,
  armedAt,
  lastFrameAt,
  pendingUserInput,
  coreActive,
  coreCompleted = false,
  idleTimeoutMs = CORE_NO_RESPONSE_IDLE_MS,
  hardCapMs = CORE_NO_RESPONSE_DEFAULT_HARD_CAP_MS,
}) {
  if (pendingUserInput) return 'suspended'
  if (coreCompleted) return 'completed'

  const idleMs = Math.max(0, now - lastFrameAt)
  if (idleMs >= hardCapMs) return 'failed'
  if (idleMs < idleTimeoutMs) return 'waiting'
  if (coreActive === false) return 'failed'
  return 'stalled'
}
