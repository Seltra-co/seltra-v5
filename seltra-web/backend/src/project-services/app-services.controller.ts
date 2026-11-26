// Public API consumed by generated apps (browser SPAs on Vercel). Trust boundary:
//   X-Seltra-App-Key (publishable, identifies the project) + Origin allowlist + optional Bearer session.
// app_id is derived from the key; nothing in the path or body can select another project.
import { Body, Controller, Delete, Get, Headers, HttpCode, Ip, Param, Patch, Post, Query, Req, Res } from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import { Actor, DataService } from './data.service'
import { AppAuthService } from './app-auth.service'
import { FilesService } from './files.service'
import { DEFAULT_LIMITS, ProjectRecord, ProvisioningService } from './provisioning.service'
import { RateLimiter } from './rate-limiter'
import { ServiceError } from './service-error'

const perClient = new RateLimiter(120, 60_000)
const perProject = new RateLimiter(DEFAULT_LIMITS.maxRequestsPerMinute, 60_000)

const bearer = (header?: string) => header?.match(/^Bearer\s+([A-Za-z0-9_-]{32,128})$/)?.[1]

@ApiExcludeController()
@Controller('app-services/v1')
export class AppServicesController {
  constructor(private readonly provisioning: ProvisioningService, private readonly data: DataService, private readonly auth: AppAuthService, private readonly files: FilesService) {}

  @Get('health')
  health() { return { ok: true } }

  /**
   * Editor preview only: the sandbox origin is unique per app, so an app whose registered preview origin equals the
   * caller's Origin receives its (public) app id + key. Published apps get these as build variables instead.
   */
  @Get('bootstrap')
  async bootstrap(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const origin = req.header('origin')
    if (!this.provisioning.configured || !origin) throw new ServiceError(404, 'NOT_AVAILABLE', 'Not available.')
    const project = await this.provisioning.resolvePreview(origin)
    if (!project) throw new ServiceError(404, 'NOT_AVAILABLE', 'Project services are not ready for this preview yet.')
    res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Cache-Control', 'no-store')
    return { appId: project.appId, key: project.publishableKey, providers: this.auth.oauthProviders(project), methods: project.capabilities.authentication.methods ?? [], storageCategories: project.capabilities.storage.categories ?? [] }
  }

  @Post('auth/register')
  async register(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Body() body: Record<string, unknown>) {
    const project = await this.project(req, res, key, ip, 'auth')
    return this.auth.register(project, (body ?? {}) as { email: unknown; password: unknown }, { ip, userAgent: req.header('user-agent') })
  }

  @Post('auth/login') @HttpCode(200)
  async login(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Body() body: Record<string, unknown>) {
    const project = await this.project(req, res, key, ip, 'auth')
    return this.auth.login(project, (body ?? {}) as { email: unknown; password: unknown }, { ip, userAgent: req.header('user-agent') })
  }

  @Post('auth/logout') @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization?: string) {
    const project = await this.project(req, res, key, ip, 'auth')
    await this.auth.logout(project, bearer(authorization))
    return { ok: true }
  }

  @Post('auth/verify/request') @HttpCode(200)
  async verifyRequest(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization?: string) {
    const project = await this.project(req, res, key, ip, 'auth')
    const session = await this.auth.authenticate(project, bearer(authorization))
    if (!session) throw new ServiceError(401, 'UNAUTHENTICATED', 'Sign in to continue.')
    return this.auth.requestEmailVerification(project, session.user.id, req.header('origin'), { ip })
  }

  @Post('auth/verify/confirm') @HttpCode(200)
  async verifyConfirm(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Body() body: Record<string, unknown>) {
    const project = await this.project(req, res, key, ip, 'auth')
    return this.auth.confirmEmailVerification(project, body?.token)
  }

  @Post('auth/password/forgot') @HttpCode(200)
  async forgot(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Body() body: Record<string, unknown>) {
    const project = await this.project(req, res, key, ip, 'auth')
    return this.auth.forgotPassword(project, body?.email, req.header('origin'), { ip })
  }

  @Post('auth/password/reset') @HttpCode(200)
  async reset(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Body() body: Record<string, unknown>) {
    const project = await this.project(req, res, key, ip, 'auth')
    return this.auth.resetPassword(project, body?.token, body?.password)
  }

  @Post('auth/magic/request') @HttpCode(200)
  async magicRequest(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Body() body: Record<string, unknown>) {
    const project = await this.project(req, res, key, ip, 'auth')
    return this.auth.requestMagicLink(project, body?.email, req.header('origin'), { ip })
  }

  @Post('auth/magic/confirm') @HttpCode(200)
  async magicConfirm(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Body() body: Record<string, unknown>) {
    const project = await this.project(req, res, key, ip, 'auth')
    return this.auth.confirmMagicLink(project, body?.token, { ip, userAgent: req.header('user-agent') })
  }

  @Post('auth/oauth/google/start') @HttpCode(200)
  async oauthStart(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string) {
    const project = await this.project(req, res, key, ip, 'auth')
    return this.auth.oauthStart(project, req.header('origin'))
  }

  /** Browser redirect from Google (no app key header: the signed state identifies the project). */
  @Get('auth/oauth/google/callback')
  async oauthCallback(@Res() res: Response, @Query('code') code?: string, @Query('state') state?: string, @Query('error') error?: string) {
    try {
      const target = await this.auth.oauthCallback((appId) => this.provisioning.get(appId), { code, state, error })
      res.setHeader('Cache-Control', 'no-store'); res.setHeader('Referrer-Policy', 'no-referrer')
      res.redirect(302, target)
    } catch (e) {
      res.status(400).type('text/plain').send(e instanceof ServiceError ? e.message : 'Sign-in could not be completed.')
    }
  }

  @Post('auth/oauth/exchange') @HttpCode(200)
  async oauthExchange(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Body() body: Record<string, unknown>) {
    const project = await this.project(req, res, key, ip, 'auth')
    return this.auth.oauthExchange(project, body?.code, { ip, userAgent: req.header('user-agent') })
  }

  @Post('files') @HttpCode(201)
  async upload(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization: string | undefined, @Query('category') category?: string, @Query('name') name?: string) {
    const project = await this.project(req, res, key, ip, 'write')
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    return this.files.upload(project, await this.actor(project, authorization), { category, name, contentType: req.header('content-type'), bytes })
  }

  @Get('files')
  async listFiles(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization: string | undefined, @Query('category') category?: string, @Query('limit') limit?: string) {
    const project = await this.project(req, res, key, ip, 'read')
    return this.files.list(project, await this.actor(project, authorization), { category, limit: limit ? Number(limit) : undefined })
  }

  @Get('files/:id/url')
  async fileUrl(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization: string | undefined, @Param('id') id: string) {
    const project = await this.project(req, res, key, ip, 'read')
    return this.files.url(project, await this.actor(project, authorization), id)
  }

  @Delete('files/:id') @HttpCode(200)
  async deleteFile(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization: string | undefined, @Param('id') id: string) {
    const project = await this.project(req, res, key, ip, 'write')
    return this.files.remove(project, await this.actor(project, authorization), id)
  }

  @Get('auth/me')
  async me(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization?: string) {
    const project = await this.project(req, res, key, ip, 'read')
    const session = await this.auth.authenticate(project, bearer(authorization))
    if (!session) throw new ServiceError(401, 'UNAUTHENTICATED', 'Sign in to continue.')
    return { user: session.user }
  }

  @Get('collections/:name/records')
  async list(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization: string | undefined, @Param('name') name: string, @Query() query: Record<string, string>) {
    const project = await this.project(req, res, key, ip, 'read')
    const { limit, cursor, ...where } = query
    return this.data.list(project, name, await this.actor(project, authorization), { limit: limit ? Number(limit) : undefined, cursor, where })
  }

  @Post('collections/:name/records')
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization: string | undefined, @Param('name') name: string, @Body() body: unknown) {
    const project = await this.project(req, res, key, ip, 'write')
    return this.data.create(project, name, await this.actor(project, authorization), body)
  }

  @Get('collections/:name/records/:id')
  async getOne(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization: string | undefined, @Param('name') name: string, @Param('id') id: string) {
    const project = await this.project(req, res, key, ip, 'read')
    return this.data.get(project, name, await this.actor(project, authorization), id)
  }

  @Patch('collections/:name/records/:id')
  async patch(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization: string | undefined, @Headers('if-match') ifMatch: string | undefined, @Param('name') name: string, @Param('id') id: string, @Body() body: unknown) {
    const project = await this.project(req, res, key, ip, 'write')
    const version = ifMatch && /^"?\d{1,9}"?$/.test(ifMatch) ? Number(ifMatch.replace(/"/g, '')) : undefined
    return this.data.update(project, name, await this.actor(project, authorization), id, body, version)
  }

  @Delete('collections/:name/records/:id') @HttpCode(200)
  async remove(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Headers('x-seltra-app-key') key: string | undefined, @Ip() ip: string, @Headers('authorization') authorization: string | undefined, @Param('name') name: string, @Param('id') id: string) {
    const project = await this.project(req, res, key, ip, 'write')
    return this.data.remove(project, name, await this.actor(project, authorization), id)
  }

  private async project(req: Request, res: Response, key: string | undefined, ip: string, kind: 'auth' | 'read' | 'write'): Promise<ProjectRecord> {
    if (!this.provisioning.configured) throw new ServiceError(503, 'SERVICES_UNAVAILABLE', 'Project services are not available.')
    const project = key ? await this.provisioning.resolveKey(key) : null
    if (!project) throw new ServiceError(401, 'INVALID_APP_KEY', 'Missing or invalid app key.')
    if (project.status === 'SUSPENDED') throw new ServiceError(403, 'PROJECT_SUSPENDED', 'This project is suspended.')
    if (project.status !== 'READY') throw new ServiceError(503, 'PROJECT_UNAVAILABLE', 'This project is not ready yet.')
    const origin = req.header('origin')
    if (origin && !project.allowedOrigins.includes(origin)) throw new ServiceError(403, 'ORIGIN_NOT_ALLOWED', 'This origin is not allowed for the project.')
    if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin') }
    const clientLimit = kind === 'auth' ? 30 : kind === 'write' ? 60 : 120
    const wait = perClient.take(`${project.appId}:${kind}:${ip}`, Date.now(), clientLimit)
      || perProject.take(project.appId, Date.now(), project.limits.maxRequestsPerMinute ?? DEFAULT_LIMITS.maxRequestsPerMinute)
    if (wait) { res.setHeader('Retry-After', String(wait)); throw new ServiceError(429, 'RATE_LIMITED', 'Too many requests.', wait) }
    res.setHeader('Cache-Control', 'no-store')
    return project
  }

  private async actor(project: ProjectRecord, authorization?: string): Promise<Actor> {
    const token = bearer(authorization)
    if (!token) return { kind: 'anonymous' }
    const session = await this.auth.authenticate(project, token)
    // A presented-but-invalid token is an error, not silent anonymity: the client must re-authenticate.
    if (!session) throw new ServiceError(401, 'SESSION_EXPIRED', 'Your session has expired. Sign in again.')
    return { kind: 'user', userId: session.user.id, role: session.user.role }
  }
}
