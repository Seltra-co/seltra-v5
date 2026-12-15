export function terminalCoreFailure(input: {
  outcome: string
  hasBlueprint: boolean
  hasSource: boolean
  expectedBuild?: boolean
  appSourceWritten?: boolean
  awaitingUser?: boolean
  conversation?: boolean
  error?: string
}): { reason: string } | null
