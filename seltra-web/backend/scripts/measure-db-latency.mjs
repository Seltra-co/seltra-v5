import 'dotenv/config'
import os from 'node:os'
import { PrismaClient } from '@prisma/client'
import { performance } from 'node:perf_hooks'

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  console.error('DATABASE_URL is not configured.')
  process.exitCode = 1
} else {
  const url = new URL(connectionString)
  const pooledNeon = /-pooler(?:\.|$)/i.test(url.hostname)
  if (!url.searchParams.has('connect_timeout')) url.searchParams.set('connect_timeout', '15')
  if (!url.searchParams.has('pool_timeout')) url.searchParams.set('pool_timeout', '30')
  if (pooledNeon && !url.searchParams.has('pgbouncer')) url.searchParams.set('pgbouncer', 'true')
  if (pooledNeon && !url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', '5')

  const laterSorted = (values) => [...values].sort((a, b) => a - b)
  const client = new PrismaClient({
    log: ['error'],
    datasources: { db: { url: url.toString() } },
  })

  try {
    const timings = []
    for (let index = 0; index < 20; index += 1) {
      const startedAt = performance.now()
      await client.$queryRaw`SELECT 1`
      timings.push(performance.now() - startedAt)
    }
    const sorted = laterSorted(timings)
    const later = laterSorted(timings.slice(1))
    const median = (values) => values.length % 2
      ? values[Math.floor(values.length / 2)]
      : (values[values.length / 2 - 1] + values[values.length / 2]) / 2
    const laterMedian = median(later)
    const connectionLimit = url.searchParams.get('connection_limit') ?? `${os.cpus().length * 2 + 1} (Prisma default)`
    console.log(JSON.stringify({
      query: 'SELECT 1',
      samples: timings.length,
      databaseHost: url.hostname,
      timingsMs: {
        min: Math.round(sorted[0] * 100) / 100,
        median: Math.round(median(sorted) * 100) / 100,
        max: Math.round(sorted.at(-1) * 100) / 100,
        first: Math.round(timings[0] * 100) / 100,
        laterMedian: Math.round(laterMedian * 100) / 100,
        firstSlowerThanLaterMedian: timings[0] > laterMedian,
      },
      pool: {
        connectionLimit,
        poolTimeoutSeconds: url.searchParams.get('pool_timeout') ?? '10 (Prisma default)',
        connectTimeoutSeconds: url.searchParams.get('connect_timeout') ?? '5 (Prisma default)',
        pgbouncer: url.searchParams.get('pgbouncer') ?? (pooledNeon ? 'true' : 'false'),
        prismaClientReusedByBackend: true,
      },
    }))
  } catch (error) {
    const name = error instanceof Error ? error.name : 'DatabaseError'
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown'
    console.error(JSON.stringify({ error: 'SELECT 1 measurement failed.', name, code }))
    process.exitCode = 1
  } finally {
    await client.$disconnect()
  }
}
