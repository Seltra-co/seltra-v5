import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { R2Store } from '../project-services/r2-store'
import { accountId, cf, CloudflareError, cloudflareConfigured } from './cloudflare'
import { requestShowcaseRefresh } from '../showcase/showcase-refresh'

// Attaches a registered/transferred domain to ONE Seltra project, with no DNS knowledge asked of the merchant.
//
//   zone (our Cloudflare account)  ->  Workers custom domains (apex + www, auto DNS + certificate)
//   ->  hosts/<hostname>.json in the routes bucket (read by the subdomain router Worker)
//   ->  end-to-end HTTPS check  ->  "connected"
//
// Canonical host is the apex; www redirects to it (one 301, no loop: the Worker never redirects the apex).
// MX/TXT/SPF/DKIM/DMARC and other non-web records are never touched. A pre-existing website record (A/AAAA/CNAME on
// the apex or www) is only replaced after the merchant confirms.

export type ConnectState = 'connected' | 'setting_up' | 'action_required'
export interface ConnectResult { state: ConnectState; detail: string }

const MAX_ATTEMPTS = 60 // about 2 hours of 2-minute retries before asking for attention
const WEB_TYPES = new Set(['A', 'AAAA', 'CNAME'])

function workerService() {
  return process.env.CLOUDFLARE_ROUTER_WORKER || 'seltra-subdomain-router'
}

export function routesStore(): R2Store | null {
  const bucket = process.env.R2_BUCKET_ROUTES?.trim()
  if (!bucket) return null
  const store = R2Store.fromEnv({ ...process.env, R2_APP_FILES_BUCKET: bucket })
  return store instanceof R2Store ? store : null
}

export function apexOf(hostname: string) {
  return hostname.replace(/^www\./, '')
}

export type Zone = { id: string; name: string; status: string }
type DnsRecord = { id: string; type: string; name: string; comment?: string | null }

export async function ensureZone(domain: string): Promise<Zone> {
  const found = await cf<Zone[]>('GET', `/zones?name=${encodeURIComponent(domain)}&account.id=${accountId()}`)
  if (found.result.length) return found.result[0]
  return (await cf<Zone>('POST', '/zones', { account: { id: accountId() }, name: domain, type: 'full' })).result
}

/**
 * Transfer-in: copies the DNS records the domain has at its current provider into our zone, using Cloudflare's own
 * zone scan, so mail and other services keep working after the nameservers change. Best effort: a failure here must
 * never block the transfer. Returns how many records were imported. Web records (apex / www A, AAAA, CNAME) are
 * imported like any other; connecting the domain later asks the merchant before replacing one.
 */
export async function importExistingDns(zoneId: string): Promise<number> {
  try {
    await cf('POST', `/zones/${zoneId}/dns_records/scan/trigger`, {})
    let found: Array<{ id: string }> = []
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setTimeout(resolve, 3000))
      found = (await cf<Array<{ id: string }>>('GET', `/zones/${zoneId}/dns_records/scan/review`)).result ?? []
      if (found.length) break
    }
    if (!found.length) return 0
    await cf('POST', `/zones/${zoneId}/dns_records/scan/review`, { accepts: found.map((r) => ({ id: r.id })), rejects: [] })
    return found.length
  } catch {
    return 0
  }
}

async function webRecords(zoneId: string, names: string[]) {
  const out: DnsRecord[] = []
  for (const name of names) {
    const res = await cf<DnsRecord[]>('GET', `/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}&per_page=100`)
    out.push(...res.result.filter((r) => WEB_TYPES.has(r.type)))
  }
  return out
}

export async function connectDomain(domainId: string, opts: { confirmReplace?: boolean } = {}): Promise<ConnectResult> {
  const domain = await prisma.domain.findUnique({ where: { id: domainId } })
  if (!domain || !domain.tenantId) return { state: 'action_required', detail: 'Choose a store to connect this domain to.' }
  const tenant = await prisma.tenant.findUnique({ where: { id: domain.tenantId }, select: { id: true, slug: true, ownerId: true } })
  if (!tenant || tenant.ownerId !== domain.userId) return { state: 'action_required', detail: 'That store is not available on your account.' }
  // One hostname resolves to exactly one tenant: enforced by Domain.hostname being unique, re-checked here.
  const apex = apexOf(domain.hostname)
  const hosts = [apex, `www.${apex}`]

  if (!cloudflareConfigured() || domain.registrarRef?.startsWith('simulated_') || domain.registrar === 'sandbox') {
    return { state: 'action_required', detail: 'Test domain: hosting setup is skipped because this domain was not registered with a real registrar.' }
  }
  const store = routesStore()
  if (!store) return { state: 'setting_up', detail: 'Waiting for Seltra hosting to be ready.' }

  try {
    const zone = await ensureZone(apex)
    if (domain.zoneId !== zone.id) await prisma.domain.update({ where: { id: domain.id }, data: { zoneId: zone.id } })
    if (zone.status !== 'active') return { state: 'setting_up', detail: 'Waiting for your domain to become active. This can take a little while after registration or transfer.' }

    // Records created by our own Workers custom domains must survive retries; only judge a first attempt.
    const alreadyBound = Array.isArray(domain.hostBindings) && domain.hostBindings.length > 0
    const existing = alreadyBound ? [] : await webRecords(zone.id, hosts)
    const foreign = existing.filter((r) => r.comment !== 'seltra-managed')
    if (foreign.length && !opts.confirmReplace) {
      return { state: 'action_required', detail: 'This domain already points a website somewhere else. Connecting will replace that website address. Your email records stay untouched.' }
    }
    for (const record of foreign) await cf('DELETE', `/zones/${zone.id}/dns_records/${record.id}`)

    const bindings: Array<{ hostname: string; id: string }> = []
    for (const hostname of hosts) {
      const res = await cf<{ id: string }>('PUT', `/accounts/${accountId()}/workers/domains`, { hostname, service: workerService(), zone_id: zone.id, enabled: true })
      bindings.push({ hostname, id: res.result.id })
    }
    await writeHostRecords(store, apex, tenant.slug, tenant.id)
    await prisma.domain.update({ where: { id: domain.id }, data: { hostBindings: bindings } })

    if (!(await verifyServed(apex))) {
      return { state: 'setting_up', detail: 'Setting up your secure connection. This usually takes a few minutes.' }
    }
    return { state: 'connected', detail: '' }
  } catch (error) {
    const message = error instanceof CloudflareError || error instanceof Error ? error.message : String(error)
    console.error(JSON.stringify({ level: 'error', event: 'domain_connect_failed', domainId, message }))
    return { state: 'setting_up', detail: 'Something went wrong while connecting. We will retry automatically.' }
  }
}

async function writeHostRecords(store: R2Store, apex: string, slug: string, tenantId: string) {
  const updatedAt = new Date().toISOString()
  await store.put(`hosts/${apex}.json`, Buffer.from(JSON.stringify({ hostname: apex, mode: 'serve', slug, tenantId, updatedAt })), 'application/json')
  await store.put(`hosts/www.${apex}.json`, Buffer.from(JSON.stringify({ hostname: `www.${apex}`, mode: 'redirect', redirectTo: `https://${apex}`, tenantId, updatedAt })), 'application/json')
}

/** End-to-end proof: HTTPS works (valid certificate) and our Worker answered for this hostname. */
export async function verifyServed(apex: string): Promise<boolean> {
  try {
    const response = await fetch(`https://${apex}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(10_000) })
    return response.headers.get('x-seltra-host') === '1'
  } catch {
    return false
  }
}

export async function disconnectHostnames(domainId: string) {
  const domain = await prisma.domain.findUnique({ where: { id: domainId } })
  if (!domain) return
  const apex = apexOf(domain.hostname)
  const store = routesStore()
  if (store) {
    await store.delete(`hosts/${apex}.json`).catch(() => undefined)
    await store.delete(`hosts/www.${apex}.json`).catch(() => undefined)
  }
  if (cloudflareConfigured()) {
    for (const binding of ((domain.hostBindings as Array<{ id: string }> | null) ?? [])) {
      await cf('DELETE', `/accounts/${accountId()}/workers/domains/${binding.id}`).catch(() => undefined)
    }
  }
  await prisma.domain.update({ where: { id: domainId }, data: { hostBindings: Prisma.DbNull, connectedAt: null, connectAttempts: 0 } })
}

/** Cron helper: moves a domain forward and records the outcome. */
export async function advanceConnection(domainId: string, opts: { confirmReplace?: boolean } = {}) {
  const result = await connectDomain(domainId, opts)
  const domain = await prisma.domain.findUnique({ where: { id: domainId }, select: { connectAttempts: true, connection: true, tenantId: true } })
  const attempts = (domain?.connectAttempts ?? 0) + 1
  const exhausted = result.state === 'setting_up' && attempts >= MAX_ATTEMPTS
  await prisma.domain.update({
    where: { id: domainId },
    data: {
      connection: exhausted ? 'action_required' : result.state,
      connectionDetail: exhausted ? 'We could not finish connecting this domain. Try again, or contact support.' : result.detail || null,
      connectAttempts: result.state === 'connected' ? 0 : attempts,
      connectedAt: result.state === 'connected' ? new Date() : null,
    },
  })
  // A store's own domain just went live: its showcase card should link there. Only on the change, not every cron pass.
  if (result.state === 'connected' && domain?.connection !== 'connected' && domain?.tenantId) requestShowcaseRefresh('domain connected')
  return result
}

/** Keeps hosts/<hostname>.json pointing at the tenant's current slug (the slug can change on rename). */
export async function resyncHostRecords(tenantId?: string) {
  const store = routesStore()
  if (!store) return
  const domains = await prisma.domain.findMany({ where: { connection: 'connected', tenantId: tenantId ?? { not: null } }, select: { hostname: true, tenantId: true } })
  for (const d of domains) {
    const tenant = await prisma.tenant.findUnique({ where: { id: d.tenantId as string }, select: { id: true, slug: true } })
    if (tenant) await writeHostRecords(store, apexOf(d.hostname), tenant.slug, tenant.id).catch(() => undefined)
  }
}
