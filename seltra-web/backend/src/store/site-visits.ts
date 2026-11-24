/**
 * Visits to a published site, read from Cloudflare Analytics Engine.
 *
 * The subdomain router Worker (edge/subdomain-router/worker.js) writes one data point per page view:
 *   index1 = slug, blob1 = slug, blob2 = path, blob3 = source, blob4 = country, blob5 = device, blob6 = visitor hash
 * A "visit" is one distinct visitor hash in the period (the hash is salted per day and never stored raw), so the
 * same person coming back on another day counts again, and refreshing the page does not.
 */
export type CountRow = { name: string; visits: number }
export type SiteVisits = {
  /** False when the analytics dataset or API token is not set up: the numbers below are then empty, not zero. */
  configured: boolean
  /** True when the query itself failed (token without access, dataset not created yet, network). */
  unavailable?: boolean
  days: number
  total: number
  daily: Array<{ day: string; visits: number }>
  sources: CountRow[]
  pages: CountRow[]
  countries: CountRow[]
  devices: CountRow[]
}

type VisitsEnv = Partial<Record<'CF_ACCOUNT_ID' | 'CLOUDFLARE_ACCOUNT_ID' | 'CF_ANALYTICS_TOKEN' | 'CLOUDFLARE_API_TOKEN' | 'SITE_VISITS_DATASET', string>>

const DATASET_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

export function emptyVisits(days: number, configured: boolean, unavailable = false): SiteVisits {
  return { configured, ...(unavailable ? { unavailable } : {}), days, total: 0, daily: [], sources: [], pages: [], countries: [], devices: [] }
}

/** The five queries for one site. Slug and dataset are validated here because they are placed in the SQL text. */
export function visitQueries(dataset: string, slug: string, days: number): Record<'total' | 'daily' | 'sources' | 'pages' | 'countries' | 'devices', string> {
  if (!DATASET_PATTERN.test(dataset)) throw new Error('Invalid analytics dataset name.')
  if (!SLUG_PATTERN.test(slug)) throw new Error('Invalid site slug.')
  const range = Math.min(90, Math.max(1, Math.trunc(days)))
  const where = `index1 = '${slug}' AND timestamp > NOW() - INTERVAL '${range}' DAY`
  const grouped = (column: string) => `SELECT ${column} AS name, COUNT(DISTINCT blob6) AS visits FROM ${dataset} WHERE ${where} GROUP BY name ORDER BY visits DESC LIMIT 10`
  return {
    total: `SELECT COUNT(DISTINCT blob6) AS visits FROM ${dataset} WHERE ${where}`,
    daily: `SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, COUNT(DISTINCT blob6) AS visits FROM ${dataset} WHERE ${where} GROUP BY day ORDER BY day`,
    sources: grouped('blob3'),
    pages: grouped('blob2'),
    countries: grouped('blob4'),
    devices: grouped('blob5'),
  }
}

const count = (value: unknown): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0
}

export async function fetchSiteVisits(input: { slug: string; days: number; env?: VisitsEnv; fetcher?: typeof fetch }): Promise<SiteVisits> {
  const env = input.env ?? (process.env as VisitsEnv)
  const days = Math.min(90, Math.max(1, Math.trunc(input.days) || 7))
  const account = (env.CF_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || '').trim()
  const token = (env.CF_ANALYTICS_TOKEN || env.CLOUDFLARE_API_TOKEN || '').trim()
  const dataset = (env.SITE_VISITS_DATASET || 'seltra_site_visits').trim()
  if (!account || !token) return emptyVisits(days, false)
  const queries = visitQueries(dataset, input.slug, days)
  const fetcher = input.fetcher ?? fetch
  const run = async (sql: string): Promise<Array<Record<string, unknown>>> => {
    const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/analytics_engine/sql`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
      body: sql,
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) throw new Error(`Analytics query failed (${response.status}).`)
    const body = (await response.json().catch(() => ({}))) as { data?: unknown }
    return Array.isArray(body.data) ? (body.data as Array<Record<string, unknown>>) : []
  }
  try {
    const [total, daily, sources, pages, countries, devices] = await Promise.all([queries.total, queries.daily, queries.sources, queries.pages, queries.countries, queries.devices].map(run))
    const rows = (list: Array<Record<string, unknown>>): CountRow[] => list.map((row) => ({ name: String(row.name ?? '').slice(0, 200) || 'Unknown', visits: count(row.visits) })).filter((row) => row.visits > 0)
    return {
      configured: true,
      days,
      total: count(total[0]?.visits),
      daily: daily.map((row) => ({ day: String(row.day ?? '').slice(0, 10), visits: count(row.visits) })).filter((row) => row.day),
      sources: rows(sources),
      pages: rows(pages),
      countries: rows(countries),
      devices: rows(devices),
    }
  } catch {
    return emptyVisits(days, true, true)
  }
}
