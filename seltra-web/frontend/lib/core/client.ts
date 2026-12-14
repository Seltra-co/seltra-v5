import { fetchWithSeltraAuth } from '../auth-session'

export type CoreSession = {
  coreToken: string
  expiresIn: number
  workspaceId: string
  creditWorkspaceId?: string
  coreWorkspaceKey: string
  storeSlug: string
  plan: string
  limits: Record<string, unknown>
  /** Set by the dashboard when the session arrives: when this token really expires (epoch ms). */
  expiresAt?: number
}

type CoreIpcEnvelope<T> = {
  __dyadIpcEnvelope: 'dyad-ipc-envelope-v1'
  ok: boolean
  value?: T
  error?: { name?: string; message?: string; code?: string }
}

const RETRYABLE_RPC_CHANNELS = new Set([
  'distributed-machine:dispatch',
  'distributed-machine:subscribe',
  'app-blueprint:edit-field',
  'app-blueprint:approve',
  'get-app',
  'get-chat',
  'list-apps',
  'select-app-for-preview',
  'set-app-theme',
  'user-input:get-pending',
])
const WORKSPACE_SYNC_MAX_ATTEMPTS = 3
// A confirmed save (about 30 s) plus the gateway's build check and evidence upload, with headroom.
const WORKSPACE_SYNC_TIMEOUT_MS = 180_000
const NON_RETRYABLE_WORKSPACE_SYNC_CODES = new Set([
  'app_deleted',
  'files_verify_rejected',
  'forbidden',
  'invalid_restore_manifest',
  'invalid_verify_response',
  'manifest_not_verified',
  'tenant_mismatch',
  'unauthorized',
])

function isRetryableWorkspaceSyncError(error: unknown): boolean {
  const failure = error as { status?: unknown; code?: unknown }
  if (typeof failure.code === 'string' && NON_RETRYABLE_WORKSPACE_SYNC_CODES.has(failure.code.toLowerCase())) return false
  if (typeof failure.status === 'number') {
    return [408, 425, 429, 500, 502, 503, 504].includes(failure.status)
  }
  return error instanceof TypeError
    || (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))
}

function unwrapCoreIpcEnvelope<T>(value: unknown): T {
  if (!value || typeof value !== 'object' || (value as { __dyadIpcEnvelope?: unknown }).__dyadIpcEnvelope !== 'dyad-ipc-envelope-v1') {
    return value as T
  }
  const envelope = value as CoreIpcEnvelope<T>
  if (!envelope.ok) {
    const error = new Error(envelope.error?.message || 'Seltra Core RPC failed.') as Error & { code?: string }
    error.name = envelope.error?.name || error.name
    if (envelope.error?.code) error.code = envelope.error.code
    throw error
  }
  return envelope.value as T
}

export class CoreClient {
  private workspaceIdValue?: string
  private coreSessionValue?: CoreSession
  private coreSessionToken?: string
  private coreSessionExpiresAt = 0
  private coreSessionRefresh?: Promise<CoreSession>
  readonly traceId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
  constructor(private readonly getSession: () => Promise<CoreSession>, private readonly refreshSession: () => Promise<CoreSession> = getSession) {}

  get workspaceId() { return this.workspaceIdValue }

  private async currentSession(): Promise<CoreSession> {
    const session = this.coreSessionValue ?? await this.getSession()
    if (!this.coreSessionValue || session.coreToken !== this.coreSessionToken) {
      this.coreSessionValue = session
      this.coreSessionToken = session.coreToken
      // A cached session may be minutes old: use its real expiry, not "expiresIn from now".
      this.coreSessionExpiresAt = session.expiresAt ?? Date.now() + Math.max(1, session.expiresIn) * 1_000
    }
    if (Date.now() + 30_000 < this.coreSessionExpiresAt) return session

    if (!this.coreSessionRefresh) {
      this.coreSessionRefresh = this.refreshSession().then((refreshed) => {
        this.coreSessionValue = refreshed
        this.coreSessionToken = refreshed.coreToken
        this.coreSessionExpiresAt = Date.now() + Math.max(1, refreshed.expiresIn) * 1_000
        return refreshed
      }).finally(() => { this.coreSessionRefresh = undefined })
    }
    return this.coreSessionRefresh
  }

  private get baseUrl() {
    const url = process.env.NEXT_PUBLIC_CORE_URL
    if (!url) throw new Error('The Seltra builder is not configured.')
    const parsed = new URL(url)
    if (process.env.NODE_ENV === 'production' && (parsed.protocol !== 'https:' || ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname))) {
      throw new Error('Seltra Core is misconfigured for production. Set NEXT_PUBLIC_CORE_URL to the HTTPS address of the Core gateway (for example, https://build.seltra.co).')
    }
    // The local gateway binds to 127.0.0.1. Browsers may resolve `localhost`
    // to ::1 first, where the dev gateway is not listening, which breaks the
    // WebSocket upgrade even though ordinary HTTP health checks may fall back.
    if (parsed.hostname === 'localhost') parsed.hostname = '127.0.0.1'
    return parsed.toString().replace(/\/$/, '')
  }

  async invoke<T>(channel: string, args: unknown[] = [], runtimeSession?: string): Promise<T> {
    let session = await this.currentSession()
    const body = JSON.stringify({ args, undefinedArgs: args.flatMap((arg, i) => arg === undefined ? [i] : []) })
    const send = () => {
      return fetch(`${this.baseUrl}/api/rpc/${encodeURIComponent(channel)}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${session.coreToken}`,
          'content-type': 'application/json',
          'x-seltra-run-id': this.traceId,
          ...(runtimeSession ? { 'x-runtime-session': runtimeSession } : {}),
        },
        body,
      })
    }
    // Retry only idempotent operations. A dispatch reuses its messageId, so a
    // lost response replays the same actor command rather than duplicating it.
    const retryable = RETRYABLE_RPC_CHANNELS.has(channel)
    let response: Response | undefined
    for (let attempt = 0; ; attempt += 1) {
      try {
        response = await send()
        if (!retryable || attempt >= 2 || ![502, 503, 504].includes(response.status)) break
      } catch (error) {
        if (!retryable || attempt >= 2) throw error
      }
      await new Promise((resolve) => window.setTimeout(resolve, 500 * (attempt + 1)))
    }
    if (!response) throw new Error('Builder request did not return a response.')
    if (response.status === 401) {
      const coreFailure = await response.clone().json().catch(() => ({})) as { error?: unknown }
      if (!coreFailure.error) {
        const result = await response.json().catch(() => ({})) as { statusCode?: unknown }
        if (result.statusCode === 401) {
          throw Object.assign(new Error('Your Seltra session has expired. Sign in again.'), { status: 401 })
        }
      }
      session = await this.refreshSession()
      this.coreSessionValue = session
      this.coreSessionToken = session.coreToken
      this.coreSessionExpiresAt = Date.now() + Math.max(1, session.expiresIn) * 1_000
      response = await send()
    }
    const result = await response.json().catch(() => ({})) as { ok?: boolean; result?: T; message?: string; error?: { message?: string; code?: string } }
    if (!response.ok || !result.ok) throw Object.assign(new Error(result.error?.message || result.message || 'Builder request failed.'), { code: result.error?.code, status: response.status })
    // Core's Electron IPC boundary wraps invoke results in a success/error
    // envelope. Its own web bridge unwraps that envelope before returning to
    // the renderer; Seltra talks to the gateway directly and must do the same
    // or create-app/create-chat/machine RPCs see the envelope as their result.
    return unwrapCoreIpcEnvelope<T>(result.result)
  }

  async probePreview(appId: number): Promise<{ ready: boolean; status: number; previewUrl?: string }> {
    const session = await this.currentSession()
    const response = await fetch(`${this.baseUrl}/api/preview/probe`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session.coreToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ appId }),
      cache: 'no-store',
      signal: AbortSignal.timeout(6_000),
    })
    const result = await response.json().catch(() => ({})) as { ready?: unknown; status?: unknown; previewUrl?: unknown; error?: { message?: string } }
    if (!response.ok || typeof result.ready !== 'boolean' || typeof result.status !== 'number') throw new Error(result.error?.message || 'Could not verify the app preview.')
    return { ready: result.ready, status: result.status, ...(typeof result.previewUrl === 'string' ? { previewUrl: result.previewUrl } : {}) }
  }

  /**
   * Project Brief routes on the gateway (/api/brief/get|patch|choose-direction|directions|approve). Errors keep the
   * gateway's code and, for BRIEF_CONFLICT, the latest version, so the screen can reload only what changed.
   */
  async brief<T>(route: 'get' | 'patch' | 'choose-direction' | 'directions' | 'approve', body: Record<string, unknown>, timeoutMs = 20_000): Promise<T> {
    const session = await this.currentSession()
    const get = route === 'get'
    const query = get ? `?${new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)])).toString()}` : ''
    const response = await fetch(`${this.baseUrl}/api/brief/${route}${query}`, {
      method: get ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${session.coreToken}`, ...(get ? {} : { 'content-type': 'application/json' }), 'x-seltra-run-id': this.traceId },
      ...(get ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    })
    const result = await response.json().catch(() => ({})) as T & { error?: { code?: string; message?: string; latestVersion?: number; diagnosis?: string } }
    if (!response.ok) {
      throw Object.assign(new Error(result.error?.message || 'The plan could not be updated.'), {
        status: response.status,
        code: result.error?.code,
        ...(typeof result.error?.latestVersion === 'number' ? { latestVersion: result.error.latestVersion } : {}),
        ...(typeof result.error?.diagnosis === 'string' ? { diagnosis: result.error.diagnosis } : {}),
      })
    }
    return result
  }

  /** Ask the gateway to start this project's sandbox in the background; resolves as soon as it is accepted. */
  async warm(): Promise<void> {
    const session = await this.currentSession()
    await fetch(`${this.baseUrl}/api/runtime/warm`, {
      method: 'POST',
      headers: { authorization: `Bearer ${session.coreToken}`, 'content-type': 'application/json' },
      body: '{}',
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    })
  }

  async syncNow(runId?: string): Promise<{ ok: true; verified: true }> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const session = await this.currentSession()
        const response = await fetch(`${this.baseUrl}/api/workspace/sync-now`, {
          method: 'POST',
          headers: { authorization: `Bearer ${session.coreToken}`, 'content-type': 'application/json' },
          body: JSON.stringify(runId ? { runId } : {}),
          cache: 'no-store',
          signal: AbortSignal.timeout(WORKSPACE_SYNC_TIMEOUT_MS),
        })
        const result = await response.json().catch(() => ({})) as { ok?: unknown; verified?: unknown; code?: string; error?: { code?: string } }
        if (!response.ok || result.ok !== true) {
          const code = result.code || result.error?.code || `workspace_sync_http_${response.status}`
          throw Object.assign(new Error(code), { code, status: response.status })
        }
        if (result.verified !== true) {
          throw Object.assign(new Error('Workspace manifest was not verified.'), { code: 'manifest_not_verified' })
        }
        return { ok: true, verified: true }
      } catch (error) {
        if (attempt + 1 >= WORKSPACE_SYNC_MAX_ATTEMPTS || !isRetryableWorkspaceSyncError(error)) throw error
        const baseDelay = 250 * (2 ** attempt)
        const delay = Math.round(baseDelay * (0.8 + Math.random() * 0.4))
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
    }
  }

  async wsTicket(): Promise<string> {
    const accessToken = localStorage.getItem('seltra:token')
    const session = await this.currentSession()
    this.workspaceIdValue = session.workspaceId
    const response = await fetchWithSeltraAuth('/api/v5/builder/ws-ticket', {
      method: 'POST', headers: { authorization: `Bearer ${accessToken || ''}`, 'content-type': 'application/json', 'x-seltra-run-id': this.traceId },
      body: JSON.stringify({ tenantId: session.workspaceId, coreToken: session.coreToken }), cache: 'no-store',
    })
    const payload = await response.json().catch(() => ({})) as { ticket?: string; message?: string; code?: string }
    if (!response.ok || !payload.ticket) {
      throw Object.assign(new Error('Could not reconnect to the builder.'), {
        status: response.status,
        ...(payload.code ? { code: payload.code } : {}),
      })
    }
    return payload.ticket
  }

  get eventsUrl() {
    const url = new URL(`${this.baseUrl}/api/events`)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    return url
  }
}
