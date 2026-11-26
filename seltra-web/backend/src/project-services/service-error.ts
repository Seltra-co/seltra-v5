import { HttpException } from '@nestjs/common'

/** Safe, client-facing error with a stable machine code. Never carries driver/database details. */
export class ServiceError extends HttpException {
  constructor(status: number, readonly code: string, message: string, readonly retryAfterSeconds?: number) {
    super({ code, message }, status)
  }
}
