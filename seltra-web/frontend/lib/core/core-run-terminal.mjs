export function terminalCoreFailure({
  outcome,
  hasBlueprint,
  hasSource,
  awaitingUser = false,
  expectedBuild = false,
  appSourceWritten = true,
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
  // An approved build turn that ends without a single app source file written produced nothing: the preview is still the
  // empty starter. A blueprint or a live preview URL is not evidence of a build, so they do not excuse this.
  if (outcome === 'completed' && !awaitingUser && expectedBuild && !appSourceWritten) {
    return { reason: error || 'The build stopped before any app code was written. Nothing was built, so please try again.' }
  }
  return null
}
