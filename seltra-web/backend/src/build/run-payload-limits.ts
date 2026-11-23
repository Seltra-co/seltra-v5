import { PayloadTooLargeException } from '@nestjs/common'

export const MAX_RUN_FAILED_PAYLOAD_BYTES = 32 * 1024

export function assertRunEventPayloadSize(type: string, payload: Record<string, unknown>) {
  if (type !== 'run.failed') return
  const payloadBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8')
  if (payloadBytes > MAX_RUN_FAILED_PAYLOAD_BYTES) {
    throw new PayloadTooLargeException(
      `run.failed payload exceeds the ${MAX_RUN_FAILED_PAYLOAD_BYTES}-byte limit.`,
    )
  }
}
