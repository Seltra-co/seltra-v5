export function isKnownCoreChannel(channel: string | null): boolean
export function parseCoreEventFrame(source: string): {
  channel?: string
  payload: unknown
}
export function projectCoreEvent(channel: string | null, payload: unknown): {
  title: string
  payload: string
}
export function createCoreFrameRingBuffer(limit?: number): {
  push(source: string, channel?: string, timestamp?: string): void
  snapshot(): Array<{
    channel: string | null
    bytes: number
    timestamp: string
    preview?: string
  }>
}

export function planUpdateText(payload: unknown): string
export function withPlanText(reply: string, planText: string): string
