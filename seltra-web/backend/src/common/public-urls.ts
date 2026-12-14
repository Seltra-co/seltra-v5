// Public addresses used in links that leave the backend (payment return pages, payment callbacks).
// Production sets SELTRA_FRONTEND_URL (used by billing, domains and email links); the payment code once read only
// FRONTEND_URL, which fell back to localhost and sent paying customers to http://localhost:3000. Read both, and never
// fall back to a local address in production.

const trim = (value: string) => value.replace(/\/+$/, '')
const isProduction = () => process.env.NODE_ENV === 'production'

/** The Seltra dashboard / confirmation-page origin, e.g. https://commerce.seltra.co. */
export function seltraFrontendUrl(): string {
  const configured = process.env.SELTRA_FRONTEND_URL || process.env.FRONTEND_URL
  if (configured && !(isProduction() && isLocal(configured))) return trim(configured)
  return isProduction() ? 'https://commerce.seltra.co' : 'http://localhost:3000'
}

/** This backend's public origin (without /api/v5). Render sets RENDER_EXTERNAL_URL on every web service. */
export function seltraApiOrigin(): string {
  const configured = process.env.SELTRA_BASE_URL || process.env.RENDER_EXTERNAL_URL
  if (configured && !(isProduction() && isLocal(configured))) return trim(configured).replace(/\/api\/v5$/, '')
  return isProduction() ? 'https://seltra-v5-merchant-backend.onrender.com' : 'http://localhost:3001'
}

/**
 * Origin for email links that open a page this backend serves (an invoice): the frontend proxies /api/v5, so in
 * production it is the Seltra domain. A recipient opens the email on another device, so a public origin always wins
 * over a local one: in local development that is the API tunnel (SELTRA_BASE_URL), when one is configured.
 */
export function publicDocumentOrigin(): string {
  const frontend = seltraFrontendUrl()
  if (!isLocal(frontend)) return frontend
  const api = seltraApiOrigin()
  return isLocal(api) ? frontend : api
}

function isLocal(value: string) {
  try {
    const host = new URL(value).hostname
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
  } catch {
    return true
  }
}
