'use client'

import { useMemo, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { businessVerticals, storeDomain, type BusinessVertical, type ShowcaseStore } from '@/lib/marketing/showcase-stores'
import { cn } from '@/lib/utils'

type Filter = 'All' | BusinessVertical

function StoreCard({ store }: { store: ShowcaseStore }) {
  const domain = storeDomain(store.url)
  // A store with its own domain is opened there; its seltra.co address is still shown and still works.
  const href = store.customDomain ? `https://${store.customDomain}/` : store.url
  return (
    <article className="group flex min-w-0 flex-col" data-testid="business-store-card">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="relative block aspect-[16/10] overflow-hidden rounded-[1.25rem] bg-neutral-900 shadow-[0_24px_50px_-34px_rgba(6,40,22,0.7)] ring-1 ring-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16a34a]"
        aria-label={`See ${store.name}, opens in a new tab`}
      >
        <img
          src={store.image}
          alt={`${store.name} storefront`}
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover object-top transition-transform duration-500 ease-out group-hover:scale-[1.03] motion-reduce:transition-none"
        />
        {/* On hover (or keyboard focus) the store's name and a link slide up over the screenshot. */}
        <div className="absolute inset-x-0 bottom-0 flex translate-y-full items-center gap-3 bg-[rgba(12,24,18,0.94)] px-4 py-3.5 text-white backdrop-blur-md transition-transform duration-300 ease-out group-hover:translate-y-0 group-focus-within:translate-y-0 motion-reduce:transition-none">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold tracking-[-0.01em]">{store.name}</span>
            <span className="block truncate text-[12.5px] text-white/60">{store.line}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#22c55e] px-3.5 py-2 text-[13px] font-semibold text-[#052e16]">
            See store <ArrowUpRight className="h-3.5 w-3.5" />
          </span>
        </div>
      </a>
      <div className="mt-3.5 flex items-start gap-3 px-0.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#16a34a] text-[14px] font-semibold text-white">{store.name[0]}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold tracking-[-0.01em] text-neutral-950">{store.name}</p>
          <p className="truncate text-[13px] text-neutral-500">{store.category} · {domain}</p>
          {store.customDomain ? (
            <a
              href={`https://${store.customDomain}/`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex max-w-full items-center gap-1 truncate rounded-full bg-[#16a34a]/8 px-2 py-0.5 text-[12px] font-medium text-[#15803d] hover:underline"
            >
              <span className="truncate">{store.customDomain}</span>
              <ArrowUpRight className="h-3 w-3 shrink-0" />
            </a>
          ) : null}
        </div>
        <span className="shrink-0 rounded-full border border-[#16a34a]/25 bg-white/70 px-2.5 py-0.5 text-[11.5px] font-medium text-[#15803d]">Live</span>
      </div>
    </article>
  )
}

export function StoresGallery({ stores: allStores }: { stores: ShowcaseStore[] }) {
  const [filter, setFilter] = useState<Filter>('All')
  const counts = useMemo(() => {
    const map = new Map<BusinessVertical, number>()
    for (const store of allStores) map.set(store.vertical, (map.get(store.vertical) ?? 0) + 1)
    return map
  }, [allStores])
  const filters: Filter[] = ['All', ...businessVerticals.filter((vertical) => counts.has(vertical))]
  const stores = filter === 'All' ? allStores : allStores.filter((store) => store.vertical === filter)

  return (
    <section id="stores" className="relative scroll-mt-24 px-5 py-16 sm:px-8 sm:py-24">
      <div className="mx-auto max-w-[1240px]">
        <h2 data-reveal className="max-w-3xl text-balance text-[2rem] font-semibold leading-[1.08] tracking-[-0.04em] text-neutral-950 sm:text-[2.75rem] lg:text-[3.25rem]">
          Business stores built and <span className="text-[#16a34a]">selling on Seltra</span> today.
        </h2>

        <div className="-mx-5 mt-8 overflow-x-auto px-5 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Filter stores by business">
          <div className="flex w-max gap-2 sm:w-auto sm:flex-wrap">
            {filters.map((item) => {
              const active = item === filter
              return (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(item)}
                  className={cn(
                    'inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-full px-4 text-[14px] font-medium transition-colors',
                    active ? 'bg-neutral-950 text-white' : 'bg-white/60 text-neutral-700 ring-1 ring-black/[0.06] hover:bg-white hover:text-neutral-950',
                  )}
                >
                  {item}
                  <span className={cn('text-[12px]', active ? 'text-white/60' : 'text-neutral-400')}>{item === 'All' ? allStores.length : counts.get(item)}</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3" role="tabpanel" aria-live="polite">
          {stores.map((store) => <StoreCard key={store.url} store={store} />)}
        </div>
      </div>
    </section>
  )
}
