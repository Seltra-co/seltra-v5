// Thin Cloudflare API client (Registrar, Zones, DNS, Workers custom domains). Secrets stay server-side and are
// never logged; error messages carry only status and Cloudflare error codes.
const BASE = 'https://api.cloudflare.com/client/v4'

export class CloudflareError extends Error {
  constructor(message: string, readonly status: number, readonly codes: number[] = []) { super(message) }
}

export function cloudflareConfigured() {
  return Boolean(process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID)
}

export function accountId() {
  return process.env.CLOUDFLARE_ACCOUNT_ID as string
}

export interface CfEnvelope<T> { success: boolean; result: T; errors?: Array<{ code: number; message: string }>; result_info?: { cursor?: string } }

export async function cf<T = unknown>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<CfEnvelope<T> & { httpStatus: number }> {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  })
  const json = (await response.json().catch(() => ({}))) as CfEnvelope<T>
  if (!response.ok || json.success === false) {
    const codes = (json.errors ?? []).map((e) => e.code)
    throw new CloudflareError(`Cloudflare ${method} ${path.split('?')[0].replace(/\/[0-9a-f]{32}/g, '/:id')} failed (${response.status}${codes.length ? ` code ${codes.join(',')}` : ''}${json.errors?.[0]?.message ? `: ${json.errors[0].message.slice(0, 120)}` : ''})`, response.status, codes)
  }
  return { ...json, httpStatus: response.status }
}
