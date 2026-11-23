export function terminalCoreFailure({
  outcome,
  hasBlueprint,
  hasSource,
  awaitingUser = false,
  error,
}) {
  if (outcome === 'errored') {
    return { reason: error || 'Core reported that the build failed.' }
  }
  if (outcome === 'completed' && !awaitingUser && !hasBlueprint && !hasSource) {
    return {
      reason: error || 'Core completed without writing a blueprint or app source.',
    }
  }
  return null
}
