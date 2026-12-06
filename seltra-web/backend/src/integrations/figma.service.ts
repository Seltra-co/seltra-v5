import { ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { createHash, randomBytes } from 'node:crypto'
import { resolveUserIdFromAuthorization } from '../auth/resolve-user'
import { prisma } from '../db'
import { openSecret, sealSecret } from '../billing/secret-box'

/**
 * Each merchant connects their own Figma account once, so imports read their own (also private) files with their
 * own Figma rate limit, and nobody has to rotate a shared 90-day token. Flow: the dashboard opens connectUrl() in a
 * popup, Figma redirects to callback(), the popup tells the dashboard and closes. Core asks accessTokenFor() over
 * the internal service channel; tokens never reach the browser.
 *
 * Figma docs (read 2026-12-06): authorization code flow with PKCE (S256); access tokens last 90 days and are
 * renewed with a reusable refresh token; client credentials go in a Basic header.
 */
export const FIGMA_SCOPES = 'file_content:read,current_user:read'
const AUTHORIZE_URL = 'https://www.figma.com/oauth'
const TOKEN_URL = 'https://api.figma.com/v1/oauth/token'
const REFRESH_URL = 'https://api.figma.com/v1/oauth/refresh'
const ME_URL = 'https://api.figma.com/v1/me'
const STATE_TTL_MS = 10 * 60_000
/** Renew a day early so an import never starts with a token that expires mid-request. */
const REFRESH_MARGIN_MS = 24 * 60 * 60_000

type Fetch = typeof fetch
type State = { u: string; v: string; e: number }

function base64url(buffer: Buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

@Injectable()
export class FigmaService {
  private readonly logger = new Logger(FigmaService.name)

  /** Replaceable in tests. */
  fetchImpl: Fetch = (...args) => fetch(...args)
  now: () => number = Date.now
  db = prisma

  constructor(private readonly jwt: JwtService) {}

  private settings() {
    const clientId = process.env.FIGMA_CLIENT_ID?.trim()
    const clientSecret = process.env.FIGMA_CLIENT_SECRET?.trim()
    const base = (process.env.PUBLIC_API_URL || '').trim().replace(/\/+$/, '')
    const redirectUri = process.env.FIGMA_REDIRECT_URI?.trim() || (base ? `${base}/api/v5/integrations/figma/callback` : '')
    if (!clientId || !clientSecret || !redirectUri) return undefined
    return { clientId, clientSecret, redirectUri }
  }

  private require() {
    const settings = this.settings()
    if (!settings) throw new ServiceUnavailableException('Figma import is not available right now.')
    return settings
  }

  private async userId(authorization: string | undefined) {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (!userId) throw new ForbiddenException('Sign in to import from Figma.')
    return userId
  }

  async status(authorization: string | undefined) {
    const userId = await this.userId(authorization)
    const connection = await this.db.figmaConnection.findUnique({ where: { userId }, select: { handle: true } })
    return { available: Boolean(this.settings()), connected: Boolean(connection), handle: connection?.handle ?? null }
  }

  async connectUrl(authorization: string | undefined) {
    const userId = await this.userId(authorization)
    const { clientId, redirectUri } = this.require()
    const verifier = base64url(randomBytes(32))
    const state: State = { u: userId, v: verifier, e: this.now() + STATE_TTL_MS }
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: FIGMA_SCOPES,
      state: sealSecret(JSON.stringify(state)),
      response_type: 'code',
      code_challenge: base64url(createHash('sha256').update(verifier).digest()),
      code_challenge_method: 'S256',
    })
    return { url: `${AUTHORIZE_URL}?${params.toString()}` }
  }

  /** Figma redirects the popup here. Always answers with a tiny page that reports back and closes itself. */
  async callback(query: { code?: string; state?: string; error?: string }, nonce = ''): Promise<string> {
    const callbackPage = (ok: boolean) => renderCallbackPage(ok, nonce)
    try {
      if (query.error || !query.code || !query.state) return callbackPage(false)
      let state: State
      try {
        state = JSON.parse(openSecret(query.state)) as State
      } catch {
        return callbackPage(false)
      }
      if (!state?.u || !state?.v || typeof state.e !== 'number' || state.e < this.now()) return callbackPage(false)
      const { clientId, clientSecret, redirectUri } = this.require()
      const token = await this.tokenCall(TOKEN_URL, clientId, clientSecret, {
        redirect_uri: redirectUri,
        code: query.code,
        grant_type: 'authorization_code',
        code_verifier: state.v,
      })
      if (!token.access_token || !token.refresh_token) return callbackPage(false)
      const handle = await this.handle(token.access_token)
      const data = {
        figmaUserId: String(token.user_id_string ?? token.user_id ?? ''),
        handle,
        accessTokenSealed: sealSecret(token.access_token),
        refreshTokenSealed: sealSecret(token.refresh_token),
        accessTokenExpiresAt: new Date(this.now() + expiresInMs(token.expires_in)),
      }
      await this.db.figmaConnection.upsert({ where: { userId: state.u }, create: { userId: state.u, ...data }, update: data })
      this.logger.log(JSON.stringify({ event: 'figma_connected', userId: state.u }))
      return callbackPage(true)
    } catch (error) {
      this.logger.warn(JSON.stringify({ event: 'figma_connect_failed', message: String((error as Error)?.message ?? error).slice(0, 160) }))
      return callbackPage(false)
    }
  }

  async disconnect(authorization: string | undefined) {
    const userId = await this.userId(authorization)
    await this.db.figmaConnection.deleteMany({ where: { userId } })
    return { connected: false }
  }

  /** For Core only (service secret). Renews the token when it is close to expiry. */
  async accessTokenFor(userId: string): Promise<{ accessToken: string }> {
    const connection = await this.db.figmaConnection.findUnique({ where: { userId } })
    if (!connection) throw new NotFoundException({ code: 'FIGMA_NOT_CONNECTED', message: 'Connect Figma to import this design.' })
    if (connection.accessTokenExpiresAt.getTime() - this.now() > REFRESH_MARGIN_MS)
      return { accessToken: openSecret(connection.accessTokenSealed) }
    const { clientId, clientSecret } = this.require()
    let token: TokenResponse
    try {
      token = await this.tokenCall(REFRESH_URL, clientId, clientSecret, { refresh_token: openSecret(connection.refreshTokenSealed) })
    } catch (error) {
      if (error instanceof FigmaRejected) {
        // The merchant revoked access in Figma: forget it, so the next import asks them to connect again.
        await this.db.figmaConnection.deleteMany({ where: { userId } })
        throw new NotFoundException({ code: 'FIGMA_NOT_CONNECTED', message: 'Connect Figma again to import this design.' })
      }
      throw error
    }
    if (!token.access_token) throw new ServiceUnavailableException('Figma could not be reached. Try again.')
    await this.db.figmaConnection.update({
      where: { userId },
      data: {
        accessTokenSealed: sealSecret(token.access_token),
        accessTokenExpiresAt: new Date(this.now() + expiresInMs(token.expires_in)),
        ...(token.refresh_token ? { refreshTokenSealed: sealSecret(token.refresh_token) } : {}),
      },
    })
    return { accessToken: token.access_token }
  }

  /** Core saw Figma reject the token (revoked in Figma): drop it so the merchant is asked to connect again. */
  async forget(userId: string) {
    await this.db.figmaConnection.deleteMany({ where: { userId } })
    return { connected: false }
  }

  private async tokenCall(url: string, clientId: string, clientSecret: string, body: Record<string, string>): Promise<TokenResponse> {
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(body).toString(),
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      throw new ServiceUnavailableException('Figma could not be reached. Try again.')
    }
    if (response.status === 400 || response.status === 401 || response.status === 403) throw new FigmaRejected(response.status)
    if (!response.ok) throw new ServiceUnavailableException('Figma could not be reached. Try again.')
    return (await response.json()) as TokenResponse
  }

  private async handle(accessToken: string): Promise<string | null> {
    try {
      const response = await this.fetchImpl(ME_URL, { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000) })
      if (!response.ok) return null
      const me = (await response.json()) as { handle?: unknown }
      return typeof me.handle === 'string' ? me.handle.slice(0, 120) : null
    } catch {
      return null
    }
  }
}

type TokenResponse = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  user_id_string?: string
  user_id?: number
}

class FigmaRejected extends Error {
  constructor(readonly status: number) {
    super(`Figma rejected the request (HTTP ${status}).`)
  }
}

function expiresInMs(expiresIn: unknown) {
  const seconds = Number(expiresIn)
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : 90 * 24 * 60 * 60) * 1000
}

/** The popup page. Static text only; the message carries no secrets, so any opener origin may receive it. */
export function renderCallbackPage(ok: boolean, nonce = '') {
  const text = ok ? 'Figma is connected. You can close this window.' : 'Figma was not connected. Close this window and try again.'
  return `<!doctype html><html><head><meta charset="utf-8"><title>Seltra</title><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;color:#1f1f1f"><p>${text}</p>
<script nonce="${nonce}">try{window.opener&&window.opener.postMessage({type:"seltra:figma",ok:${ok}},"*")}catch(e){}setTimeout(function(){window.close()},${ok ? 300 : 2500})</script></body></html>`
}
