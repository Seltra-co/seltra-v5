// Classification of failures on the Core connection path (Backend builder
// session/ws-ticket, then the Core events socket). Kept dependency-free so it
// can be unit-tested with node:test.

const PERMANENT_STATUSES = new Set([400, 404, 410])
const PERMANENT_CODES = new Set([
  'APP_NOT_FOUND',
  'INVALID_REQUEST',
  'MANIFEST_NOT_VERIFIED',
  'WORKSPACE_DESTROYED',
  'WORKSPACE_KEY_MISMATCH',
  'WORKSPACE_OWNER_MISMATCH',
  'WORKSPACE_RESTORE_FAILED',
  'STORE_SLUG_MISMATCH',
])

function failureParts(error) {
  if (!error || typeof error !== 'object') return { status: undefined, code: '' }
  const status = typeof error.status === 'number' ? error.status : undefined
  const code = typeof error.code === 'string' ? error.code.toUpperCase() : ''
  return { status, code }
}

/**
 * Builds the error thrown when the Backend rejects a builder session request.
 * The HTTP status must survive so the reconnect loop can tell a permanent
 * rejection (unknown/unowned project) from a transient outage.
 */
export function builderSessionError(message, status) {
  const error = new Error(message || 'Could not connect to Seltra Core.')
  error.name = 'BuilderSessionError'
  if (typeof status === 'number') error.status = status
  return error
}

export function isAccessDeniedError(error) {
  const { status, code } = failureParts(error)
  return status === 401 || status === 403 || code === 'AUTH_REQUIRED' || code === 'UNAUTHORIZED'
}

export function isPermanentConnectionError(error) {
  const { status, code } = failureParts(error)
  return (status !== undefined && PERMANENT_STATUSES.has(status)) || PERMANENT_CODES.has(code)
}

export function connectionFailureMessage(error) {
  const { status } = failureParts(error)
  if (status === 401 || status === 403) {
    return 'You no longer have access to this project. Sign in again or contact support.'
  }
  if (status === 404) {
    return 'Seltra could not find this project for your account. Refresh the dashboard or open another project.'
  }
  return 'Seltra could not safely restore this project. Your saved work has been kept. Retry or contact support.'
}
