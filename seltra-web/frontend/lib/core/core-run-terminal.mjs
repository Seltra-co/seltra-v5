export function terminalCoreFailure({
  outcome,
  hasBlueprint,
  hasSource,
  awaitingUser = false,
  conversation = false,
  expectedBuild = false,
  appSourceWritten = true,
  error,
}) {
  if (outcome === 'errored') {
    return { reason: error || 'Core reported that the build failed.' }
  }
  // A Chat or Plan turn only talks; it is not expected to write a blueprint or code.
  if (outcome === 'completed' && !awaitingUser && !conversation && !hasBlueprint && !hasSource) {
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
