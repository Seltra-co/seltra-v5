import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { Aurora } from '@/components/marketing/Aurora'
import { PromptCTA } from '@/components/marketing/PromptCTA'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { SiteHeader } from '@/components/marketing/SiteHeader'
import { CommerceTiles, commerceTools } from '@/components/marketing/businesses/CommerceTiles'
import { MadeForBusinesses } from '@/components/marketing/businesses/MadeForBusinesses'
import { StoresGallery } from '@/components/marketing/businesses/StoresGallery'
import { mergeShowcase, showcaseStores, type PublishedStore } from '@/lib/marketing/showcase-stores'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Businesses',
  description: 'Real stores built and selling on Seltra, with payments, orders, invoices and marketing in one place.',
  path: '/businesses',
})

// Static between publishes: the list is fetched once and cached under the 'showcase' tag. The backend marks the tag
// stale when a store is published, unpublished, renamed or connects its own domain (app/api/showcase/revalidate),
// so the database is asked again only after one of those, never on a timer.
const SHOWCASE_TAG = 'showcase'

const API_BASE = process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001'

/** Live stores merchants have published. The page still shows the hand-picked stores if this fails. */
async function publishedStores(): Promise<PublishedStore[]> {
  try {
    const response = await fetch(`${API_BASE}/api/v5/showcase/stores`, { cache: 'force-cache', next: { tags: [SHOWCASE_TAG] }, signal: AbortSignal.timeout(4000) })
    if (!response.ok) return []
    const body = (await response.json()) as { stores?: PublishedStore[]; data?: { stores?: PublishedStore[] } }
    return body.stores ?? body.data?.stores ?? []
  } catch {
    return []
  }
}

export default async function BusinessesPage() {
  const stores = mergeShowcase(showcaseStores, await publishedStores())
  return (
    <div className="landing-page min-h-screen">
      <SiteHeader transparentTop />

      <section className="px-3 sm:px-6">
        <div className="landing-hero-wash is-panel relative mx-auto max-w-[1400px] overflow-hidden rounded-b-[2rem] px-5 pb-12 pt-32 sm:rounded-b-[2.5rem] sm:pb-16 sm:pt-36">
          <Aurora tone="hero" />
          <div className="relative z-10 mx-auto max-w-3xl text-center">
            <span className="inline-flex items-center rounded-full border border-white/80 bg-white/60 px-3.5 py-1.5 text-[13px] font-medium text-neutral-800 backdrop-blur">For businesses</span>
            <h1 className="mt-5 text-balance text-[2.5rem] font-semibold leading-[1.02] tracking-[-0.045em] text-neutral-950 sm:text-[3.75rem] lg:text-[4.5rem]">
              More sales.<br /><span className="text-[#16a34a]">Less admin.</span>
            </h1>
            <p className="text-balance mx-auto mt-5 max-w-xl text-[15px] leading-relaxed text-neutral-600 sm:text-[17px]">
              Seltra builds your store and runs the business side with it: payments, orders, invoices, customers and marketing, all in one place.
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
              <Link href="/apply" className="btn btn-primary">Start selling <ArrowRight className="h-4 w-4" /></Link>
              <Link href="#stores" className="btn btn-secondary">See live stores</Link>
            </div>
          </div>

          <div className="relative z-10 mt-12 sm:mt-14">
            <CommerceTiles />
          </div>

          <ul className="relative z-10 mx-auto mt-10 flex max-w-4xl flex-wrap items-center justify-center gap-x-5 gap-y-2 lg:max-w-none lg:flex-nowrap lg:gap-x-6 text-[13px] font-medium text-neutral-600 sm:text-[14px]" aria-label="Included with every store">
            {commerceTools.map(({ icon: Icon, label }) => (
              <li key={label} className="inline-flex items-center gap-1.5 whitespace-nowrap"><Icon className="h-4 w-4 text-[#16a34a]" />{label}</li>
            ))}
          </ul>
        </div>
      </section>

      <StoresGallery stores={stores} />
      <MadeForBusinesses />
      <PromptCTA />
      <SiteFooter />
    </div>
  )
}
