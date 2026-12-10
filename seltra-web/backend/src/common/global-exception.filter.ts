import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { logStructuredError } from './structured-logger'

function isDatabaseUnavailable(exception: unknown) {
  if (!exception || typeof exception !== 'object') return false
  const code = 'code' in exception ? String((exception as { code?: unknown }).code ?? '') : ''
  if (code === 'P1001' || code === 'P1000' || code === 'P1017') return true
  const message = exception instanceof Error ? exception.message : ''
  return /can't reach database server|database server is running at/i.test(message)
}

/** Numeric fields an exception may expose to the caller as-is (allow-list: nothing else leaks). */
export const PASSTHROUGH_NUMBERS = ['latestVersion'] as const

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name)

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp()
    const response = ctx.getResponse<Response>()
    const request = ctx.getRequest<Request>()
    const databaseUnavailable = isDatabaseUnavailable(exception)
    const status = databaseUnavailable
      ? HttpStatus.SERVICE_UNAVAILABLE
      : exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR

    logStructuredError('http_request_failed', {
      requestId:
        request.headers['x-request-id'] ??
        request.headers['x-dyad-request-id'],
      method: request.method,
      path: request.originalUrl || request.url,
      status,
    }, exception)

    if (response.headersSent) {
      response.end()
      return
    }

    const exceptionResponse = exception instanceof HttpException
      ? exception.getResponse()
      : undefined
    const code = typeof exceptionResponse === 'object' && exceptionResponse && 'code' in exceptionResponse
      ? (exceptionResponse as { code?: unknown }).code
      : undefined
    // Safe, non-sensitive details a client needs to recover (for example the newest plan version after a conflict).
    const details: Record<string, number> = {}
    if (typeof exceptionResponse === 'object' && exceptionResponse) {
      for (const key of PASSTHROUGH_NUMBERS) {
        const value = (exceptionResponse as Record<string, unknown>)[key]
        if (typeof value === 'number' && Number.isSafeInteger(value)) details[key] = value
      }
    }
    if (status >= 400 && status < 500) {
      this.logger.warn(JSON.stringify({
        event: 'http_4xx_response',
        requestId: request.headers['x-request-id'],
        method: request.method,
        path: request.originalUrl || request.url,
        status,
        response: exceptionResponse,
      }))
    }
    let message: unknown = databaseUnavailable
      ? 'The database is unavailable. Start Postgres and try again.'
      : exception instanceof Error ? exception.message : String(exception)
    if (!databaseUnavailable && typeof exceptionResponse === 'object' && exceptionResponse && 'message' in exceptionResponse) {
      message = (exceptionResponse as { message: unknown }).message
    }

    const retryAfter = (exception as { retryAfterSeconds?: unknown })?.retryAfterSeconds
    if (typeof retryAfter === 'number' && retryAfter > 0) response.setHeader('Retry-After', String(Math.ceil(retryAfter)))

    response.status(status).json({
      statusCode: status,
      ...(typeof code === 'string' ? { code } : {}),
      ...details,
      message: Array.isArray(message) ? message.join(', ') : message,
      requestId: request.headers['x-request-id'],
      timestamp: new Date().toISOString(),
    })
  }
}
