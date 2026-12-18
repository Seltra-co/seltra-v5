import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { PublishPublicationStatus } from '@prisma/client'
import { prisma } from '../db'
import { requestShowcaseRefresh } from './showcase-refresh'

/** A published store as the public Businesses page shows it. Nothing private: name, address, picture and kind. */
export type ShowcaseStoreDto = {
  name: string
  /** The store's seltra.co address. Always present: every live store keeps it. */
  url: string
  /** The merchant's own domain, when one is connected. Shown alongside the seltra.co address, not instead of it. */
  customDomain: string | null
  image: string
  category: string | null
  /** Words that describe what the store sells, used to file it under a business type. */
  keywords: string
  publishedAt: string
}

const MAX_STORES = 60

/** "Nkuto Naturals In Project" → "Nkuto Naturals": the dashboard's working title is not the brand. */
export function storeDisplayName(appName: string | null | undefined, tenantName: string): string {
  const app = appName?.trim()
  if (app && !/^(app|my app|untitled|new app)$/i.test(app)) return app
  return tenantName.replace(/\s+(?:in\s+)?project$/i, '').trim() || tenantName
}

/** A merchant can keep their store off the showcase with `preferences.showcase = false`. */
export function showcaseAllowed(preferences: unknown): boolean {
  return !(preferences && typeof preferences === 'object' && (preferences as Record<string, unknown>).showcase === false)
}

function blueprintWords(blueprint: unknown): string {
  if (!blueprint || typeof blueprint !== 'object') return ''
  const record = blueprint as Record<string, unknown>
  return ['category', 'businessType', 'industry', 'appName', 'tagline', 'summary', 'description']
    .map((key) => (typeof record[key] === 'string' ? (record[key] as string) : ''))
    .filter(Boolean)
    .join(' ')
    .slice(0, 400)
}

@Injectable()
export class ShowcaseService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ShowcaseService.name)

  /**
   * The Businesses page is refreshed on every publish, unpublish, rename and delete. This is the safety net for a
   * missed notice (the site was unreachable at that moment): once a start and every 6 hours the page is told to look again.
   * It only costs one rebuild on the next visit.
   */
  onApplicationBootstrap() { requestShowcaseRefresh('startup') }

  @Cron('0 */6 * * *')
  refreshSafetyNet() { requestShowcaseRefresh('schedule'); this.logger.debug('Showcase refresh requested') }

  /**
   * Every live store: published, with a picture of its home page, and not opted out. A store keeps its seltra.co
   * address and, when connected, also shows its own domain. Only the marketing site asks, once per publish/unpublish/rename
   * (see showcase-refresh.ts), so there is no polling and no cache to go stale.
   */
  async publishedStores(): Promise<ShowcaseStoreDto[]> {
    const apps = await prisma.tenantApp.findMany({
      where: {
        publicationStatus: PublishPublicationStatus.PUBLISHED,
        publishedUrl: { not: null },
        tenant: { status: 'active' },
      },
      orderBy: { updatedAt: 'desc' },
      take: MAX_STORES * 2,
      select: {
        name: true,
        publishedUrl: true,
        heroSnapshotUrl: true,
        blueprint: true,
        updatedAt: true,
        tenant: { select: { id: true, name: true, businessType: true, heroSnapshotUrl: true, preferences: true } },
      },
    })
    const tenantIds = apps.map((app) => app.tenant.id)
    const domains = tenantIds.length
      ? await prisma.domain.findMany({
          where: { tenantId: { in: tenantIds }, status: 'active', connection: 'connected' },
          orderBy: { connectedAt: 'desc' },
          select: { tenantId: true, hostname: true },
        })
      : []
    const domainFor = new Map<string, string>()
    for (const domain of domains) if (domain.tenantId && !domainFor.has(domain.tenantId)) domainFor.set(domain.tenantId, domain.hostname)

    const seen = new Set<string>()
    const stores: ShowcaseStoreDto[] = []
    for (const app of apps) {
      const image = app.heroSnapshotUrl || app.tenant.heroSnapshotUrl
      if (!image || !app.publishedUrl || !showcaseAllowed(app.tenant.preferences)) continue
      const customDomain = domainFor.get(app.tenant.id) ?? null
      const url = app.publishedUrl
      const key = url.replace(/^https?:\/\//, '').replace(/\/$/, '').toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      stores.push({
        name: storeDisplayName(app.name, app.tenant.name),
        url,
        customDomain,
        image,
        category: app.tenant.businessType?.trim() || null,
        keywords: [app.tenant.businessType, app.name, app.tenant.name, blueprintWords(app.blueprint)].filter(Boolean).join(' ').slice(0, 500),
        publishedAt: app.updatedAt.toISOString(),
      })
      if (stores.length >= MAX_STORES) break
    }
    return stores
  }
}
