export type StreamConnection = 'live' | 'reconnecting' | 'closed'
export function createRunEventStream(options: {
  runId: string
  fetchSnapshot: (runId: string) => Promise<unknown[]>
  connect: (runId: string, lastSeq: number, signal: AbortSignal) => Promise<Response>
  onSnapshot: (events: unknown[]) => void
  onEvent: (event: unknown) => void
  onConnection: (connection: StreamConnection) => void
  sleep?: (ms: number) => Promise<void>
  random?: () => number
}): { ready: Promise<void>; stop: () => void; reconcile: () => Promise<void>; readonly lastSeq: number; readonly terminalSeen: boolean }
