//seltra-web/backend/src/main.ts
// Load .env before any module is imported: modules read process.env (e.g. JWT_SECRET) at import time.
import 'dotenv/config'
import { NestFactory } from '@nestjs/core'
import { Logger, RequestMethod, ValidationPipe } from '@nestjs/common'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import { AppModule } from './app.module'
import * as bodyParser from 'body-parser'
import type { NextFunction, Request, Response } from 'express'
import { InternalOpsModule } from './internal-ops/internal-ops.module'
import { randomUUID } from 'node:crypto'
import { GlobalExceptionFilter } from './common/global-exception.filter'
import { requestDatabaseMetrics } from './db'
import { requestAborted, requestFinished, requestStarted, startRuntimeMetrics } from './common/runtime-metrics'
import { preferHybridKeyExchange } from './common/post-quantum-tls'
import { createApiBurstLimit } from './common/api-burst-limit'

const SLOW_REQUEST_MS = Number(process.env.SLOW_REQUEST_MS) || 1500

async function bootstrap() {
  const logger = new Logger('Bootstrap')
  logger.log(`Outbound TLS key exchange: ${preferHybridKeyExchange() === 'hybrid' ? 'hybrid X25519MLKEM768, classical fallback' : 'classical (runtime has no ML-KEM)'} on OpenSSL ${process.versions.openssl}`)
  process.on('unhandledRejection', (reason) => {
    console.error(JSON.stringify({
      level: 'error',
      event: 'process_unhandled_rejection',
      timestamp: new Date().toISOString(),
      errorName: reason instanceof Error ? reason.name : typeof reason,
      errorMessage: reason instanceof Error ? reason.message : String(reason),
    }))
  })
  process.on('uncaughtException', (error) => {
    console.error(JSON.stringify({
      level: 'error',
      event: 'process_uncaught_exception',
      timestamp: new Date().toISOString(),
      errorName: error.name,
      errorMessage: error.message,
    }))
  })
  if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET === 'change-me')) {
    throw new Error('JWT_SECRET must be configured with at least 32 characters in production.')
  }
  const app = await NestFactory.create(AppModule)
  app.useGlobalFilters(new GlobalExceptionFilter())
  app.getHttpAdapter().getInstance().set('trust proxy', 1)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const candidate = req.header('x-request-id') ?? req.header('x-dyad-request-id')
    const requestId = candidate && /^[A-Za-z0-9._:-]{1,128}$/.test(candidate) ? candidate : randomUUID()
    req.headers['x-request-id'] = requestId
    res.setHeader('X-Request-ID', requestId)
    const startedAt = Date.now()
    requestStarted()
    const dbMetrics = { queryCount: 0, sequentialRounds: 0, totalDbMs: 0, active: 0, cache: new Map<string, unknown>() }
    const measuredPaths = new Set([
      '/api/v5/seltra/store/core-workspace',
      '/api/v5/builder/session',
      '/api/v5/internal/core/ws-ticket/redeem',
      '/api/v5/auth/me',
    ])
    res.on('finish', () => {
      const measuredRunRequest = req.method === 'POST' && (
        req.path === '/api/v5/runs' ||
        req.path === '/api/v5/builder/ws-ticket' ||
        /^\/api\/v5\/runs\/(?:internal\/)?[^/]+\/events$/.test(req.path)
      )
      if (measuredPaths.has(req.path) || measuredRunRequest) console.info(JSON.stringify({ event: 'request_db_metrics', requestId, method: req.method, path: req.path, status: res.statusCode, queryCount: dbMetrics.queryCount, sequentialRounds: dbMetrics.sequentialRounds, totalDbMs: Math.round(dbMetrics.totalDbMs) }))
      const latencyMs = Date.now() - startedAt
      // Long-lived streams (SSE, run events) are not slow requests.
      const streaming = String(res.getHeader('content-type') || '').includes('text/event-stream')
      const slow = !streaming && latencyMs >= SLOW_REQUEST_MS
      requestFinished(res.statusCode, latencyMs, slow)
      if (req.path === '/health' || req.path === '/api/v5/health' || req.path === '/api/v5/health/ready') return
      // One line per request. The path never includes the query string, so tokens and emails in URLs stay out of logs.
      const line = JSON.stringify({
        level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 || slow ? 'warn' : 'info',
        event: 'http_request_completed',
        timestamp: new Date().toISOString(),
        requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        latencyMs,
        slow,
        clientIpVerified: Boolean(req.header('x-seltra-client-ip-sig')),
      })
      if (res.statusCode >= 500) console.error(line)
      else console.info(line)
    })
    // A request the client abandons (closed tab, dropped network, a stream the page stopped) never emits
    // 'finish'. Count it here so inFlight shows real load, and log it so dropped requests are visible.
    res.on('close', () => {
      if (res.writableFinished) return
      const latencyMs = Date.now() - startedAt
      const streaming = String(res.getHeader('content-type') || '').includes('text/event-stream')
      requestAborted()
      if (streaming) return
      console.info(JSON.stringify({
        level: 'warn',
        event: 'http_request_aborted',
        timestamp: new Date().toISOString(),
        requestId,
        method: req.method,
        path: req.path,
        latencyMs,
      }))
    })
    requestDatabaseMetrics.run(dbMetrics, next)
  })
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestedUrl = req.url
    if (/^\/api\/v1(?:\/|\?|$)/.test(requestedUrl)) {
      req.url = requestedUrl.replace(/^\/api\/v1(?=\/|\?|$)/, '/api/v5')
    } else if (/^\/internal\/(?:ops|core)(?:\/|\?|$)/.test(requestedUrl)) {
      req.url = `/api/v5${requestedUrl}`
    }
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=()')
    if (req.url.startsWith('/api/v5/')) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    }
    if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    next()
  })
  app.use(createApiBurstLimit())
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))

  //Raise JSON + raw body limits to handle base64 image uploads
  // File uploads arrive as raw bytes (validated server-side by magic number); scoped to that one route.
  app.use('/api/v5/app-services/v1/files', bodyParser.raw({ type: () => true, limit: `${(Number(process.env.APP_UPLOAD_MAX_MB) || 10) + 1}mb` }))
  app.use(bodyParser.json({
    limit: `${process.env.SELTRA_ENGINE_MAX_BODY_MB || 20}mb`,
    // Payment webhooks are signed over the exact raw bytes.
    verify: (req, _res, buf) => { const url = (req as Request).url; if (url.includes('/webhooks/payments/') || url.includes('/webhooks/moolre')) (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf) },
  }))
  app.use(bodyParser.urlencoded({ limit: '15mb', extended: true }))

  // Static allowlist for known non-tenant origins (marketing site, admin dashboard, local dev)
  const STATIC_ALLOWED_ORIGINS = new Set([
    'http://localhost:3000',
    'http://localhost:5173',
    'http://localhost:8080',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:8080',
    'https://seltra.co',
    'https://www.seltra.co',
    'https://seltra-merchant.vercel.app',
    'https://seltra-v5-merchant.vercel.app',
    'https://seltra-v5-merchant-pi.vercel.app',
    // Production merchant dashboard.
    'https://commerce.seltra.co',
    // More origins without a code change: CORS_ALLOWED_ORIGINS=https://a.example,https://b.example
    ...(process.env.CORS_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter((origin) => /^https?:\/\/[^/\s]+$/i.test(origin)),
  ])

  // Matches any merchant storefront subdomain, e.g. https://glow-luxe-skincare.seltra.co
  const TENANT_SUBDOMAIN_REGEX = /^https:\/\/[a-z0-9-]+\.seltra\.co$/
  // Ops dashboard previews (Vercel / Lovable)
  const OPS_ORIGIN_REGEX =
    /^https:\/\/([a-z0-9-]+\.)*(seltra-ops|seltra-ops-platform)([a-z0-9-]*)?\.(vercel\.app|lovable\.app)$/i
  // Local/LAN Next.js (http://192.168.x.x:3000) — needed when testing from Network URL
  const LOCAL_LAN_ORIGIN_REGEX =
    /^http:\/\/(localhost|127\.0\.0\.1|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2}):(3000|3001|5173|8080)$/i
  // Merchant marketing / app Vercel previews
  const MERCHANT_VERCEL_ORIGIN_REGEX =
    /^https:\/\/([a-z0-9-]+\.)*(seltra|seltra-merchant|seltra-v5|seltra-v5-merchant)([a-z0-9-]*)?\.vercel\.app$/i

  app.enableCors((req, callback) => {
    const isPublicStorefrontRoute = req.path.startsWith('/api/v5/storefront/')
    // Generated apps call the project-services API from arbitrary Vercel/preview origins with NO cookies. The
    // controller enforces the per-project origin allowlist on the actual request, so CORS here just reflects.
    const isAppServicesRoute = req.path.startsWith('/api/v5/app-services/')
    callback(null, {
      origin: (origin, originCallback) => {
        // Requests with no Origin header (server-to-server, curl, Postman, webhooks) — allow
        if (!origin) return originCallback(null, true)
        if (isAppServicesRoute) return originCallback(null, true)

        const isAllowed =
          STATIC_ALLOWED_ORIGINS.has(origin) ||
          (isPublicStorefrontRoute && TENANT_SUBDOMAIN_REGEX.test(origin)) ||
          OPS_ORIGIN_REGEX.test(origin) ||
          LOCAL_LAN_ORIGIN_REGEX.test(origin) ||
          MERCHANT_VERCEL_ORIGIN_REGEX.test(origin)

        if (isAllowed) {
          return originCallback(null, true)
        }

        logger.warn(`Blocked CORS request from origin: ${origin}`)
        // Do not throw — Nest maps Error callbacks to HTTP 500; false is enough to deny.
        return originCallback(null, false)
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'x-internal-api-key',
        'x-ops-actor',
        'Idempotency-Key',
        'If-Match',
        'X-Seltra-App-Key',
        'Last-Event-ID',
        'X-Request-ID',
        'X-Dyad-Request-Id',
      ],
      credentials: !isPublicStorefrontRoute && !isAppServicesRoute,
    })
  })

  app.setGlobalPrefix('api/v5', {
    exclude: [{ path: 'v1/(.*)', method: RequestMethod.ALL }],
  })

  // Graceful shutdown
  app.enableShutdownHooks()

  /**
   * ------------------------------------
   * Swagger Configuration
   * ------------------------------------
   */
  // const config = new DocumentBuilder()
  //   .setTitle('Seltra API')
  //   .setDescription(
  //     'Official API documentation for the Seltra commerce platform.',
  //   )
  //   .setVersion('1.0.0')
  //   .addServer(
  //     'http://localhost:3001',
  //     'Local Development',
  //   )
  //   .addServer(
  //     'https://api.seltra.co',
  //     'Production',
  //   )
  //   .addBearerAuth(
  //     {
  //       type: 'http',
  //       scheme: 'bearer',
  //       bearerFormat: 'JWT',
  //     },
  //     'access-token',
  //   )
  //   .build()

  const opsConfig = new DocumentBuilder()
    .setTitle('Seltra Internal Ops API')
    .setDescription('Official internal operations API documentation for Seltra merchant and ops network communication.')
    .setVersion('1.0.0')
    .addServer(
      'http://localhost:3001',
      'Local Development',
    )
    .addServer(
      'https://seltra-merchant-backend.onrender.com',
      'Production',
    )
    .addApiKey(
      {
        type: 'apiKey',
        name: 'x-internal-api-key',
        in: 'header',
        description: 'Internal ops API key. The guard accepts the current or previous key from the server environment.',
      },
      'internal-api-key',
    )
    .build()

  // const document = SwaggerModule.createDocument(app, config)
  // SwaggerModule.setup('api/docs', app, document)

  const opsDocument = SwaggerModule.createDocument(app, opsConfig, {
    include: [
      InternalOpsModule,
    ],
  })

  // The internal ops API map is not public: in production it is served only when explicitly enabled.
  if (process.env.NODE_ENV !== 'production' || process.env.INTERNAL_DOCS_ENABLED === 'true') SwaggerModule.setup('internal/docs', app, opsDocument)

  const port = process.env.SELTRA_ENGINE_PORT || process.env.PORT
    ? parseInt(process.env.SELTRA_ENGINE_PORT || process.env.PORT || '3001', 10)
    : 3001

  await app.listen(port)
  // Render's load balancer keeps connections open for up to 60s: outlive it so it never reuses a socket we just closed.
  const server = app.getHttpServer() as import('http').Server
  server.keepAliveTimeout = 65_000
  server.headersTimeout = 66_000
  startRuntimeMetrics()

  const baseUrl =
    process.env.RENDER_EXTERNAL_URL ||
    `http://localhost:${port}`

  logger.log(`Seltra API is running on port ${port}`)
  logger.log(`Health endpoint: ${baseUrl}/api/v5/health`)
  logger.log(`Seltra Engine endpoint: http://localhost:${port}/v1 (API key present: ${Boolean(process.env.SELTRA_ENGINE_BOOTSTRAP_KEY) ? 'yes' : 'no bootstrap key'})`)
  logger.log(`Internal ops Swagger: ${baseUrl}/internal/docs`)
  logger.log(`[Config] SELTRA_HERO_SECONDARY_CARD = ${process.env.SELTRA_HERO_SECONDARY_CARD}`)
  logger.log(`Keep-alive cron: self-ping every 14 minutes`)
}

bootstrap()
