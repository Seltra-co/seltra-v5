// Google OAuth (authorization-code + PKCE) for generated apps. Stateless: the signed `state` carries the project,
// the app origin to return to, a nonce and an expiry; the PKCE verifier is derived from the nonce, so no server
// session is needed and any backend instance can complete the flow.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { ServiceError } from './service-error'

const STATE_TTL_MS = 10 * 60 * 1000

export interface OAuthState { a: string; o: string; n: string; e: number }
export interface GoogleProfile { subject: string; email: string; emailVerified: boolean; name: string | null }

const secret = () => process.env.OAUTH_STATE_SECRET || process.env.JWT_SECRET || ''
const b64 = (b: Buffer) => b.toString('base64url')

export function googleConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.GOOGLE_OAUTH_CLIENT_ID?.trim() && env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() && secret().length >= 16)
}

export function redirectUri(env: NodeJS.ProcessEnv = process.env): string {
  const base = (env.PROJECT_SERVICES_PUBLIC_URL || env.PUBLIC_API_URL || '').replace(/\/+$/, '').replace(/\/api\/v5$/, '')
  return `${base}/api/v5/app-services/v1/auth/oauth/google/callback`
}

export function signState(appId: string, origin: string, now = Date.now()): { state: string; verifier: string } {
  const payload: OAuthState = { a: appId, o: origin, n: randomBytes(16).toString('base64url'), e: now + STATE_TTL_MS }
  const body = b64(Buffer.from(JSON.stringify(payload)))
  const sig = b64(createHmac('sha256', secret()).update(body).digest())
  return { state: `${body}.${sig}`, verifier: verifierFor(payload.n) }
}

export function readState(state: unknown, now = Date.now()): { payload: OAuthState; verifier: string } {
  if (typeof state !== 'string' || state.length > 1200 || !state.includes('.')) throw new ServiceError(400, 'INVALID_STATE', 'Sign-in could not be completed. Start again.')
  const [body, sig] = state.split('.')
  const expected = createHmac('sha256', secret()).update(body).digest()
  const given = Buffer.from(sig ?? '', 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new ServiceError(400, 'INVALID_STATE', 'Sign-in could not be completed. Start again.')
  let payload: OAuthState
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch { throw new ServiceError(400, 'INVALID_STATE', 'Sign-in could not be completed. Start again.') }
  if (typeof payload.a !== 'string' || typeof payload.o !== 'string' || typeof payload.n !== 'string' || typeof payload.e !== 'number' || payload.e < now) throw new ServiceError(400, 'STATE_EXPIRED', 'Sign-in took too long. Start again.')
  return { payload, verifier: verifierFor(payload.n) }
}

const verifierFor = (nonce: string) => b64(createHmac('sha256', secret()).update(`pkce:${nonce}`).digest())
const challengeFor = (verifier: string) => b64(createHash('sha256').update(verifier).digest())

export function googleAuthUrl(state: string, verifier: string, env: NodeJS.ProcessEnv = process.env): string {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_OAUTH_CLIENT_ID!, redirect_uri: redirectUri(env), response_type: 'code', scope: 'openid email profile',
    state, code_challenge: challengeFor(verifier), code_challenge_method: 'S256', prompt: 'select_account',
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`
}

export async function exchangeGoogleCode(code: string, verifier: string, fetcher: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): Promise<GoogleProfile> {
  const tokenRes = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!, redirect_uri: redirectUri(env), grant_type: 'authorization_code', code_verifier: verifier }),
    signal: AbortSignal.timeout(10_000),
  })
  const token = await tokenRes.json().catch(() => ({})) as { access_token?: string }
  if (!tokenRes.ok || !token.access_token) throw new ServiceError(502, 'OAUTH_FAILED', 'Google sign-in failed. Try again.')
  const infoRes = await fetcher('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(10_000) })
  const info = await infoRes.json().catch(() => ({})) as { sub?: string; email?: string; email_verified?: boolean; name?: string }
  if (!infoRes.ok || !info.sub || !info.email) throw new ServiceError(502, 'OAUTH_FAILED', 'Google sign-in failed. Try again.')
  return { subject: info.sub, email: info.email.trim().toLowerCase(), emailVerified: info.email_verified === true, name: info.name?.slice(0, 120) ?? null }
}
