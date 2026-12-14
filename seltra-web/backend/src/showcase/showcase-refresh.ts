import { Logger } from '@nestjs/common'
import { seltraFrontendUrl } from '../common/public-urls'

const logger = new Logger('ShowcaseRefresh')

/**
 * Tells the Seltra website (the same Vercel app as the dashboard) that the list of live stores changed (a store was published, unpublished or renamed).
 * The Businesses page is fully static between these events: it is rebuilt once, on its next visit, and never
 * polls the database. Fire-and-forget: a failure only means the page shows the old list until the next publish.
 */
export function requestShowcaseRefresh(reason: string): void {
  const secret = process.env.SHOWCASE_REVALIDATE_SECRET
  if (!secret) return
  const url = `${seltraFrontendUrl()}/api/showcase/revalidate`
  void fetch(url, { method: 'POST', headers: { 'x-showcase-secret': secret }, signal: AbortSignal.timeout(5000) })
    .then((response) => { if (!response.ok) logger.warn(`Showcase refresh after ${reason} returned ${response.status}`) })
    .catch(() => logger.warn(`Showcase refresh after ${reason} could not reach the marketing site`))
}
