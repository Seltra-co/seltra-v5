const integrationKeys = ['CORE_TOKEN_SECRET', 'CORE_SERVICE_SECRET', 'NEST_INTERNAL_URL']
const secretKeys = ['CORE_TOKEN_SECRET', 'CORE_SERVICE_SECRET']

function configuredValue(source, key) {
  const value = source?.[key]
  return typeof value === 'string' ? value.trim() : ''
}

export function resolveCoreIntegrationEnv({ processEnv, coreWebEnv, backendEnv }) {
  const result = {}
  const missing = []

  for (const key of integrationKeys) {
    const explicit = configuredValue(processEnv, key) || configuredValue(coreWebEnv, key)
    const backend = configuredValue(backendEnv, key)

    if (secretKeys.includes(key) && explicit && backend && explicit !== backend) {
      throw new Error(`${key} in the Core configuration must match backend/.env.`)
    }

    const value = explicit || backend
    if (value) result[key] = value
    else missing.push(key)
  }

  if (missing.length) {
    throw new Error(`Integrated web:dev requires ${missing.join(', ')} in backend/.env or v5-core/.env.web.`)
  }

  if (secretKeys.some((key) => result[key].length < 32)) {
    throw new Error('Core integration secrets must each contain at least 32 characters.')
  }
  if (result.CORE_TOKEN_SECRET === result.CORE_SERVICE_SECRET) {
    throw new Error('CORE_TOKEN_SECRET and CORE_SERVICE_SECRET must be different.')
  }

  let internalUrl
  try {
    internalUrl = new URL(result.NEST_INTERNAL_URL)
  } catch {
    throw new Error('NEST_INTERNAL_URL must be a valid Backend base URL.')
  }
  if (
    !['http:', 'https:'].includes(internalUrl.protocol) ||
    internalUrl.username ||
    internalUrl.password ||
    internalUrl.search ||
    internalUrl.hash ||
    !['', '/'].includes(internalUrl.pathname)
  ) {
    throw new Error('NEST_INTERNAL_URL must be an HTTP(S) Backend origin without credentials, path, query, or fragment.')
  }

  return result
}
