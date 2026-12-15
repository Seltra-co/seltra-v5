export function withDatabaseTimeouts(connectionString: string) {
  const url = new URL(connectionString)
  const isPooledNeon = /-pooler(?:\.|$)/i.test(url.hostname)
  if (!url.searchParams.has('connect_timeout')) url.searchParams.set('connect_timeout', '15')
  if (!url.searchParams.has('pool_timeout')) url.searchParams.set('pool_timeout', '30')
  // `pgbouncer=true` makes Prisma skip prepared statements, which costs several extra round trips on EVERY query
  // (measured on Neon eu-west-2: ~140ms -> ~750ms per query, which made login/ticket/redeem take seconds). Neon's
  // pooler supports protocol-level prepared statements, so it is opt-in: set DATABASE_PGBOUNCER=true only for a
  // pooler that still requires it (older PgBouncer in transaction mode).
  if (isPooledNeon && process.env.DATABASE_PGBOUNCER === 'true' && !url.searchParams.has('pgbouncer')) url.searchParams.set('pgbouncer', 'true')
  // Neon's pooler accepts thousands of client connections; 25 per instance keeps 100 merchants opening the builder
  // at once from queueing behind each other. Set connection_limit in DATABASE_URL to override.
  if (isPooledNeon && !url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', '25')
  return url.toString()
}
