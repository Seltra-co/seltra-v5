export function terminalCoreFailure(input: {
  outcome: string
  hasBlueprint: boolean
  hasSource: boolean
  awaitingUser?: boolean
  error?: string
}): { reason: string } | null
