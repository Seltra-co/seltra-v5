import { request as httpRequest } from 'node:http'

export type PreviewProbeResult = { ready: boolean; status: number }

/**
 * GET http://127.0.0.1:<port>/ with an explicit Host header. The app proxy
 * rejects requests whose Host is not its preview hostname (HTTP 421), and
 * fetch() cannot override Host, so node:http is used here.
 */
export type HostedPreviewRequest = (
  port: number,
  hostHeader: string,
  timeoutMs: number,
) => Promise<number>

const requestWithHost: HostedPreviewRequest = (port, hostHeader, timeoutMs) =>
  new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path: '/', method: 'GET', headers: { host: hostHeader }, timeout: timeoutMs },
      (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      },
    )
    req.on('timeout', () => req.destroy(Object.assign(new Error('Preview probe timed out'), { name: 'TimeoutError' })))
    req.on('error', reject)
    req.end()
  })

function isLoopbackPreviewHostname(hostname: unknown, appId: number): hostname is string {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === `app-${appId}.localhost`
}

export type PreviewProbeRuntime = {
  baseUrl: string
  rpcSecret: string
}

export class PreviewProbeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

function isTransientNetworkError(error: unknown): boolean {
  return error instanceof TypeError ||
    (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))
}

export async function probeRegisteredPreview(
  runtime: PreviewProbeRuntime,
  appId: number,
  gatewayPort: number,
  timeoutMs = 3_000,
  requestPreview: HostedPreviewRequest = requestWithHost,
): Promise<PreviewProbeResult> {
  const targetResponse = await fetch(
    `${runtime.baseUrl.replace(/\/+$/, '')}/internal/preview-target/${appId}`,
    {
      headers: { authorization: `Bearer ${runtime.rpcSecret}` },
      signal: AbortSignal.timeout(timeoutMs),
    },
  ).catch((error: unknown) => {
    if (isTransientNetworkError(error)) return undefined
    throw error
  })
  if (!targetResponse) return { ready: false, status: 0 }
  if (targetResponse.status === 404) return { ready: false, status: 404 }
  if (!targetResponse.ok) {
    throw new PreviewProbeError(
      502,
      'PREVIEW_TARGET_UNAVAILABLE',
      'Core could not resolve the registered preview target.',
    )
  }

  let target: { appId?: unknown; host?: unknown; port?: unknown; hostname?: unknown }
  try {
    target = (await targetResponse.json()) as typeof target
  } catch {
    throw new PreviewProbeError(
      502,
      'PREVIEW_TARGET_INVALID',
      'Core returned an invalid preview target.',
    )
  }
  if (
    target.appId !== appId ||
    target.host !== '127.0.0.1' ||
    typeof target.port !== 'number' ||
    !Number.isInteger(target.port) ||
    target.port < 1024 ||
    target.port > 65535 ||
    target.port === gatewayPort
  ) {
    throw new PreviewProbeError(
      502,
      'PREVIEW_TARGET_INVALID',
      'Core returned an invalid preview target.',
    )
  }

  if (target.hostname !== undefined) {
    if (!isLoopbackPreviewHostname(target.hostname, appId)) {
      throw new PreviewProbeError(
        502,
        'PREVIEW_TARGET_INVALID',
        'Core returned an invalid preview target.',
      )
    }
    const status = await requestPreview(target.port, `${target.hostname}:${target.port}`, timeoutMs)
      .catch((error: unknown) => {
        if (isTransientNetworkError(error) || (error instanceof Error && 'code' in error)) return 0
        throw error
      })
    return { ready: status === 200, status }
  }

  const response = await fetch(`http://127.0.0.1:${target.port}/`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((error: unknown) => {
    if (isTransientNetworkError(error)) return undefined
    throw error
  })
  return response
    ? { ready: response.status === 200, status: response.status }
    : { ready: false, status: 0 }
}

/**
 * Readiness of a preview that lives in a remote (sandbox) runtime. The registered port is inside the
 * container, so the loopback probe above would test the gateway's own machine and never succeed.
 * Instead ask the signed preview route on the gateway Worker, which reaches the app through the
 * sandbox's proxy, exactly the way the browser will.
 */
export async function probeRemotePreview(
  remote: {
    previewBaseUrl(appId: number): string
    signUrl(method: string, url: string): Record<string, string>
  },
  appId: number,
  timeoutMs = 4_000,
  fetchImpl: typeof fetch = fetch,
): Promise<PreviewProbeResult> {
  const url = `${remote.previewBaseUrl(appId)}/`
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: remote.signUrl('GET', url),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })
    await response.body?.cancel().catch(() => undefined)
    return { ready: response.status === 200, status: response.status }
  } catch (error) {
    if (isTransientNetworkError(error)) return { ready: false, status: 0 }
    throw error
  }
}
