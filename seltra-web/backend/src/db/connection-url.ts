export function withDatabaseTimeouts(connectionString: string) {
  const url = new URL(connectionString)
  const isPooledNeon = /-pooler(?:\.|$)/i.test(url.hostname)
  if (!url.searchParams.has('connect_timeout')) url.searchParams.set('connect_timeout', '15')
  if (!url.searchParams.has('pool_timeout')) url.searchParams.set('pool_timeout', '30')
  if (isPooledNeon && !url.searchParams.has('pgbouncer')) url.searchParams.set('pgbouncer', 'true')
  if (isPooledNeon && !url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', '15')
  return url.toString()
}
