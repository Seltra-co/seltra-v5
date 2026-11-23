export type PreviewProbeResult = {
  kind: 'ready'
  result: { ready: true; status: number; previewUrl?: string }
  attempts: number
} | {
  kind: 'failed'
  reason: string
  attempts: number
} | {
  kind: 'cancelled'
  attempts: number
}

export function waitForPreview(options: {
  probe: () => Promise<{ ready: boolean; status: number; previewUrl?: string }>
  isCurrent: () => boolean
  timeoutMs?: number
  maxAttempts?: number
  initialDelayMs?: number
  maxDelayMs?: number
  sleep?: (milliseconds: number) => Promise<void>
  now?: () => number
}): Promise<PreviewProbeResult>
