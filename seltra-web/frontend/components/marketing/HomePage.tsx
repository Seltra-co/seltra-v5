//seltra-web/frontend/app/page.tsx
'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, ArrowUp, Check, ChevronDown, Clock, CreditCard, ImageIcon, LineChart, MessageSquare, Mic, Pause, Play, Plus, ShieldCheck, Sparkles, Store, Wallet, type LucideIcon } from 'lucide-react'
import { PromptCTA } from '@/components/marketing/PromptCTA'
import { MarketingComposer } from '@/components/marketing/MarketingComposer'
import { TypewriterPlaceholder } from '@/components/marketing/TypewriterPlaceholder'
import { SiteHeader } from '@/components/marketing/SiteHeader'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { cn } from '@/lib/utils'
import { showcaseStores, type ShowcaseStore } from '@/lib/marketing/showcase-stores'

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001'

const composerPrompts = [
  'Ask Seltra to launch a premium coffee brand for...',
  'Ask Seltra to open a bakery selling artisan pastries that...',
  'Ask Seltra to start an organic grocery delivery store...',
  'Ask Seltra to launch a luxury streetwear brand for...',
  'Ask Seltra to start a handmade jewelry boutique selling...',
  'Ask Seltra to open a fashion store selling...',
  'Ask Seltra to launch a skincare brand that...',
  'Ask Seltra to create a premium haircare store for...',
  'Ask Seltra to sell natural cosmetics across...',
  'Ask Seltra to build an online gadget store...',
  'Ask Seltra to sell authentic Ghanaian products worldwide...',
  'Ask Seltra to start a fresh farm produce storefront that...',
  'Ask Seltra to launch a digital agency storefront that...',
]

const heading = 'text-balance text-[2rem] font-semibold leading-[1.08] tracking-[-0.035em] text-[#141815] sm:text-[2.75rem]'
const shell = 'mx-auto w-full max-w-[1200px] px-5 sm:px-8'
const soft = 'rounded-[28px] bg-[#f5f3ee]'

// ─── Hero ─────────────────────────────────────────────────────────────────────
function Hero() {
  return (
    <section className="landing-hero-wash relative flex min-h-[58svh] items-center justify-center overflow-visible px-4 py-12 sm:min-h-[78svh] sm:px-6 sm:py-16 lg:min-h-[100svh]">
      <div className="relative z-10 mx-auto w-full max-w-3xl text-center">
        <div className="fade-in w-full">
          <h1 className="text-balance text-[clamp(1.75rem,8vw,2.1rem)] font-semibold leading-[1.12] tracking-[-0.035em] text-neutral-900 sm:text-[2.1rem]">
            Build your online store
          </h1>

          <p className="text-balance mx-auto mt-2 max-w-[22rem] px-2 text-[15px] font-normal leading-relaxed text-[#555b59] sm:max-w-xl sm:px-0 sm:text-base">
            Create a storefront by describing what you need.
          </p>

          <div className="mx-auto mt-8 w-full sm:mt-[38px]"><MarketingComposer prompts={composerPrompts} hero /></div>
        </div>
      </div>
    </section>
  )
}

function SectionHead({ eyebrow, title, children }: { eyebrow: string; title: string; children?: React.ReactNode }) {
  return (
    <div data-reveal className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
      <div>
        <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#15803d]">{eyebrow}</p>
        <h2 className={cn(heading, 'mt-3 max-w-[20ch]')}>{title}</h2>
      </div>
      {children}
    </div>
  )
}

// ─── Showcase ─────────────────────────────────────────────────────────────────

/** A row that drifts by itself, can still be swiped or scrolled, and loops without an end. */
function StoreRow({ stores, direction, paused }: { stores: ShowcaseStore[]; direction: 1 | -1; paused: boolean }) {
  const scroller = useRef<HTMLDivElement>(null)
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  useEffect(() => {
    const node = scroller.current
    if (!node) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const canHover = window.matchMedia('(hover: hover)').matches

    let visible = false
    let hovering = false
    let touching = false
    let last = performance.now()
    let raf = 0
    let pos = node.scrollLeft
    let applied = pos
    let velocity = 0
    let loop = 0

    // Measured on resize only: reading layout every frame forces a reflow while scrolling.
    const resizeObserver = new ResizeObserver(() => { loop = 0 })
    resizeObserver.observe(node)
    const loopWidth = () => {
      if (!loop) {
        const card = node.querySelector<HTMLElement>('[data-store-card]')
        loop = card ? (card.offsetWidth + (parseFloat(getComputedStyle(node).columnGap) || 0)) * stores.length : 0
      }
      return loop
    }

    const tick = (now: number) => {
      const dt = Math.min(48, now - last) / 1000
      last = now
      // Scrolled by hand (trackpad, wheel, swipe): carry on from where it was left.
      if (Math.abs(node.scrollLeft - applied) > 2) pos = node.scrollLeft
      const target = reduced || touching || pausedRef.current ? 0 : 36 * direction * (hovering ? 0.2 : 1)
      velocity += (target - velocity) * Math.min(1, dt * 3)
      if (!touching && Math.abs(velocity) > 0.5) {
        pos += velocity * dt
        const width = loopWidth()
        if (width > 0) pos = ((pos % width) + width) % width
        node.scrollLeft = pos
        applied = node.scrollLeft
      }
      raf = visible ? window.requestAnimationFrame(tick) : 0
    }

    // No work at all while the section is off screen.
    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible && !raf) { last = performance.now(); raf = window.requestAnimationFrame(tick) }
    })
    seen.observe(node)

    const enter = () => { hovering = canHover }
    const leave = () => { hovering = false }
    const start = () => { touching = true }
    const end = () => { touching = false; pos = node.scrollLeft; applied = pos }
    node.addEventListener('mouseenter', enter)
    node.addEventListener('mouseleave', leave)
    node.addEventListener('touchstart', start, { passive: true })
    node.addEventListener('touchend', end)
    node.addEventListener('touchcancel', end)
    return () => {
      window.cancelAnimationFrame(raf)
      seen.disconnect()
      resizeObserver.disconnect()
      node.removeEventListener('mouseenter', enter)
      node.removeEventListener('mouseleave', leave)
      node.removeEventListener('touchstart', start)
      node.removeEventListener('touchend', end)
      node.removeEventListener('touchcancel', end)
    }
  }, [direction, stores.length])

  return (
    <div ref={scroller} className="flex gap-4 overflow-x-auto py-2 scrollbar-none sm:gap-5">
      {/* Three copies so the loop never runs out of scroll range on wide screens. */}
      {[...stores, ...stores, ...stores].map((store, index) => {
        const copy = index >= stores.length
        return (
          <a
            key={`${store.name}-${index}`}
            data-store-card
            href={store.url}
            target="_blank"
            rel="noreferrer"
            aria-hidden={copy || undefined}
            tabIndex={copy ? -1 : undefined}
            aria-label={copy ? undefined : `${store.name}, ${store.category}. Opens in a new tab`}
            className={cn(soft, 'group block w-[78vw] max-w-[420px] flex-shrink-0 p-2.5 transition-colors duration-300 hover:bg-[#ecf3e9] sm:w-[420px]')}
          >
            <div className="relative aspect-[16/10] overflow-hidden rounded-[20px] bg-white">
              <img
                src={store.image}
                alt={copy ? '' : `${store.name} storefront`}
                width={1200}
                height={750}
                loading="lazy"
                decoding="async"
                draggable={false}
                className="h-full w-full object-cover object-top transition-transform duration-500 ease-out group-hover:scale-[1.04] motion-reduce:transition-none"
              />
            </div>
            <div className="flex items-center justify-between gap-3 px-2.5 pb-1.5 pt-3">
              <div className="min-w-0">
                <h3 className="truncate text-[16px] font-semibold tracking-tight text-[#141815]">{store.name}</h3>
                <p className="truncate text-[13px] text-[#6b716d]">{store.category}</p>
              </div>
              <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-full bg-white text-[#141815] transition-colors duration-300 group-hover:bg-[#16a34a] group-hover:text-white">
                <ArrowRight className="h-4 w-4 -rotate-45" />
              </span>
            </div>
          </a>
        )
      })}
    </div>
  )
}

const half = Math.ceil(showcaseStores.length / 2)
const firstRow = showcaseStores.slice(0, half)
const secondRow = showcaseStores.slice(half)

function Showcase() {
  const [paused, setPaused] = useState(false)
  return (
    <section id="showcase" className="pt-20 sm:pt-28">
      <div className={shell}>
        <SectionHead eyebrow="Storefront showcase" title="Live stores built with Seltra.">
          <div className="flex items-center gap-2">
            <Link href="/businesses" className="inline-flex items-center gap-1.5 rounded-full bg-[#141815] px-5 py-2.5 text-[14px] font-medium text-white transition-colors hover:bg-[#15803d]">
              All businesses <ArrowRight className="h-4 w-4" />
            </Link>
            <button type="button" onClick={() => setPaused((value) => !value)} aria-label={paused ? 'Play the showcase' : 'Pause the showcase'} className="grid h-10 w-10 place-items-center rounded-full bg-[#f5f3ee] text-[#141815] transition-colors hover:bg-[#e9e6de]">
              {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </button>
          </div>
        </SectionHead>
      </div>
      <div className="mt-8 space-y-2 sm:mt-10 sm:space-y-3">
        <StoreRow stores={firstRow} direction={1} paused={paused} />
        <StoreRow stores={secondRow} direction={-1} paused={paused} />
      </div>
    </section>
  )
}

// ─── How It Works ─────────────────────────────────────────────────────────────
const stepComposerPrompts = [
  'Ask Seltra to build an ice cream...',
  'Ask Seltra to launch a bakery selling...',
  'Ask Seltra to open a fashion store for...',
]

function ComposerVisual() {
  return (
    <div className="grid h-full place-items-center bg-[radial-gradient(120%_100%_at_0%_100%,#86e879_0%,transparent_60%),radial-gradient(100%_90%_at_100%_0%,#8fe9d2_0%,transparent_65%),linear-gradient(135deg,#d9fae9,#e9ffd9)] px-5">
      <div className="w-full rounded-[22px] bg-white p-4 text-left shadow-[0_18px_40px_-18px_rgba(10,60,30,0.35)]">
        <div className="h-[42px] overflow-hidden">
          <TypewriterPlaceholder prompts={stepComposerPrompts} typingSpeed={35} deleteSpeed={18} pauseDuration={1600} resumeDelay={200} className="text-[14px] leading-[21px] text-neutral-500" />
        </div>
        <div className="mt-3 flex items-center justify-between">
          <span className="grid h-8 w-8 place-items-center rounded-full border border-black/10 text-neutral-500"><Plus className="h-4 w-4" /></span>
          <span className="flex items-center gap-3 text-neutral-600">
            <span className="flex items-center gap-1 text-[13px] font-medium">Build <ChevronDown className="h-3.5 w-3.5" /></span>
            <Mic className="h-4 w-4" />
            <span className="grid h-8 w-8 place-items-center rounded-full bg-[#16a34a] text-white"><ArrowUp className="h-4 w-4" /></span>
          </span>
        </div>
      </div>
    </div>
  )
}

const buildSteps = ['Writing your pages', 'Photographing your products', 'Setting up checkout', 'Choosing delivery prices']

function BuildVisual() {
  return (
    <div className="grid h-full place-items-center bg-[radial-gradient(100%_90%_at_100%_100%,#7ee0c0_0%,transparent_60%),linear-gradient(160deg,#10241a,#1c4a31)] px-5">
      <div className="w-full rounded-[22px] bg-white p-4 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.6)]">
        <p className="flex items-center gap-2 text-[13px] font-semibold text-neutral-900">
          <img src="/assets/brand/mark.png" alt="" className="h-4 w-4 object-contain" /> Building your store
        </p>
        <ul className="mt-3 space-y-2.5">
          {buildSteps.map((step, index) => {
            const done = index < buildSteps.length - 1
            return (
              <li key={step} className="flex items-center gap-2.5 text-[13px] text-neutral-600">
                <span className={cn('grid h-[18px] w-[18px] place-items-center rounded-full', done ? 'bg-[#16a34a] text-white' : 'border-2 border-[#16a34a]/30 border-t-[#16a34a] animate-spin motion-reduce:animate-none')}>
                  {done && <Check className="h-3 w-3" strokeWidth={3} />}
                </span>
                {step}
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

function ShipVisual() {
  return (
    <div className="relative h-full overflow-hidden bg-[radial-gradient(100%_90%_at_0%_0%,#d9f99d_0%,transparent_60%),linear-gradient(135deg,#86efac,#34d399)]">
      {/* Anchored to the top right, where the preview and Publish are. */}
      <img
        src="/seltra/snapshots/publish.webp"
        alt="A store preview in Seltra with the Publish button"
        width={2720}
        height={1700}
        loading="lazy"
        className="absolute right-4 top-6 w-[128%] max-w-none rounded-[14px] shadow-[0_20px_40px_-18px_rgba(0,40,20,0.55)] transition-transform duration-500 ease-out group-hover:-translate-y-1 motion-reduce:transition-none"
      />
    </div>
  )
}

const steps = [
  { title: 'Describe your business', desc: "Type what you're selling, who you're selling to, and where. Seltra handles the rest.", icon: MessageSquare, Visual: ComposerVisual },
  { title: 'Seltra builds your stack', desc: 'Products, images, storefront, domain, and payments scaffolded in under minutes.', icon: Sparkles, Visual: BuildVisual },
  { title: 'Ship and scale', desc: 'Your store goes live on your subdomain. Seltra keeps it running and updated.', icon: LineChart, Visual: ShipVisual },
]

function HowItWorks() {
  return (
    <section id="pipeline" className={cn(shell, 'scroll-mt-20 pt-24 sm:pt-32')}>
      <SectionHead eyebrow="How it works" title="One prompt to live store." />
      <div className="mt-10 grid gap-5 md:grid-cols-3">
        {steps.map(({ title, desc, icon: Icon, Visual }, index) => (
          <article key={title} data-reveal style={{ ['--reveal-delay' as string]: `${index * 90}ms` }} className={cn(soft, 'group flex flex-col overflow-hidden p-2.5')}>
            <div className="h-[240px] overflow-hidden rounded-[20px]" aria-hidden={index < 2 || undefined}><Visual /></div>
            <div className="px-4 pb-4 pt-5">
              <div className="flex items-center justify-between">
                <Icon className="h-6 w-6 text-[#15803d]" strokeWidth={1.75} />
                <span className="text-[13px] font-semibold tabular-nums text-[#15803d]/70">0{index + 1}</span>
              </div>
              <h3 className="mt-4 text-[18px] font-semibold tracking-tight text-[#141815]">{title}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-[#5f6561]">{desc}</p>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}

// ─── Platform ─────────────────────────────────────────────────────────────────
type Feature = { title: string; desc: string; shot: string; alt: string; points: Array<[LucideIcon, string]> }

const features: Feature[] = [
  {
    title: 'AI store generation',
    desc: 'Describe your business, get a full storefront with branded products, copy, and images. No templates. No drag-and-drop.',
    shot: 'agent',
    alt: 'The Seltra agent screen, ready for a description of a new store',
    points: [[MessageSquare, 'Start with a sentence'], [Mic, 'Or say it out loud'], [Store, 'Your stores in one place']],
  },
  {
    title: 'Payments built in',
    desc: 'Cards, mobile money, and bank transfers wired up from day one. Ghana and Nigeria-ready.',
    shot: 'payments',
    alt: 'The Seltra payments page with a merchant balance and transactions',
    points: [[CreditCard, 'Mobile Money and cards'], [Wallet, 'A balance you can follow'], [ShieldCheck, 'Payouts confirmed by code']],
  },
  {
    title: 'Agent-run operations',
    desc: 'Your store restocks, reprices, and updates itself. You focus on traffic. The agent handles the rest.',
    shot: 'operations',
    alt: 'The Seltra dashboard with revenue, latest orders and agent suggestions',
    points: [[LineChart, 'Revenue as it happens'], [Sparkles, 'Suggestions from your agent'], [Clock, 'Orders waiting to go out']],
  },
  {
    title: 'Product AI images',
    desc: 'Upload a photo or describe your product. Seltra generates studio-quality images automatically.',
    shot: 'products',
    alt: 'The Seltra product catalogue with generated product photos',
    points: [[ImageIcon, 'Studio-style photos'], [Store, 'Live on your store'], [Check, 'Edit anything yourself']],
  },
]

/** The real dashboard: the phone layout on phones, the desktop layout everywhere else. */
function Snapshot({ shot, alt }: { shot: string; alt: string }) {
  return (
    <picture className="block w-full sm:h-full">
      <source media="(max-width: 639px)" srcSet={`/seltra/snapshots/${shot}-phone.webp`} width={1170} height={1800} />
      <img src={`/seltra/snapshots/${shot}.webp`} alt={alt} width={2400} height={1520} loading="lazy" decoding="async" className="block h-auto w-full sm:h-full sm:object-cover sm:object-left-top" />
    </picture>
  )
}

function Platform() {
  return (
    <section id="features" className={cn(shell, 'scroll-mt-20 pt-24 sm:pt-32')}>
      <SectionHead eyebrow="Seltra platform" title="Specialized agents that run your store." />
      {/* On tall desktop screens each card pins under the header and the next one slides over it. */}
      <div className="mt-10 space-y-5 lg:space-y-8">
        {features.map((feature, index) => (
          <article
            key={feature.title}
            style={{ ['--stack' as string]: `${88 + index * 16}px` }}
            className="overflow-hidden rounded-[32px] border border-black/[0.05] bg-[#f5f3ee] shadow-[0_-14px_34px_-24px_rgba(20,30,20,0.3)] lg:grid lg:h-[500px] lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:[@media(min-height:700px)]:sticky lg:[@media(min-height:700px)]:top-[var(--stack)]"
          >
            <div className="flex flex-col p-6 sm:p-9 lg:justify-between">
              <div>
                <span className="text-[13px] font-semibold tabular-nums text-[#15803d]">0{index + 1}</span>
                <h3 className="mt-3 text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-[#141815] sm:text-[1.9rem]">{feature.title}</h3>
                <p className="mt-3 max-w-[26rem] text-[15px] leading-relaxed text-[#5f6561]">{feature.desc}</p>
              </div>
              <ul className="mt-6 space-y-3">
                {feature.points.map(([Icon, label]) => (
                  <li key={label} className="flex items-center gap-3 text-[14px] font-medium text-[#2b312d]">
                    <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-white text-[#15803d]"><Icon className="h-4 w-4" /></span>
                    {label}
                  </li>
                ))}
              </ul>
            </div>
            <div className="relative min-h-0 bg-[radial-gradient(100%_100%_at_100%_0%,#b6f0cf_0%,transparent_60%),radial-gradient(90%_90%_at_0%_100%,#d8f7a8_0%,transparent_65%),linear-gradient(135deg,#e6f6ea,#d9f2e3)] px-10 pt-8 sm:pl-10 sm:pr-0 lg:pt-10">
              <div className="mx-auto h-[430px] max-w-[300px] overflow-hidden rounded-t-[34px] border-[7px] border-b-0 border-[#141615] bg-[#262626] shadow-[0_24px_50px_-24px_rgba(10,30,18,0.6)] sm:h-[380px] sm:max-w-none sm:rounded-none sm:rounded-tl-[18px] sm:border-0 sm:border-l sm:border-t sm:border-black/20 lg:h-full">
                <Snapshot shot={feature.shot} alt={feature.alt} />
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}

// ─── Traction ─────────────────────────────────────────────────────────────────
function Traction() {
  const [merchantCount, setMerchantCount] = useState(2)
  useEffect(() => {
    let alive = true
    const refresh = async () => {
      try {
        const response = await fetch(`${API_BASE}/api/v5/public/metrics`, { cache: 'no-store' })
        if (!response.ok) return
        const metrics = await response.json()
        if (alive && Number.isFinite(metrics.merchants)) setMerchantCount(metrics.merchants)
      } catch { /* retain the loading value while the API is unavailable */ }
    }
    void refresh()
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    const timer = window.setInterval(refreshWhenVisible, 120_000)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', refreshWhenVisible) }
  }, [])

  const stats: Array<[LucideIcon, string, string]> = [
    [Store, `${merchantCount.toLocaleString()}+`, 'Merchants'],
    [Clock, '15 min', 'Average time from prompt to live store'],
    [Sparkles, '100%', 'Storefronts generated with zero manual design'],
  ]
  return (
    <section id="stats" className={cn(shell, 'pt-24 sm:pt-32')}>
      <SectionHead eyebrow="Traction" title="How far Seltra has come" />
      <dl className="mt-10 grid gap-5 sm:grid-cols-3">
        {stats.map(([Icon, value, label], index) => (
          <div key={label} data-reveal style={{ ['--reveal-delay' as string]: `${index * 90}ms` }} className={cn(soft, 'flex flex-col p-7 sm:p-8')}>
            <Icon className="h-6 w-6 text-[#15803d]" strokeWidth={1.75} />
            <dt className="order-2 mt-2 max-w-[15rem] text-[15px] leading-snug text-[#5f6561]">{label}</dt>
            <dd className="order-1 mt-8 text-[3rem] font-semibold leading-none tracking-[-0.045em] text-[#141815] sm:text-[3.4rem]">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

// ─── Why ──────────────────────────────────────────────────────────────────────
function WhySeltra() {
  return (
    <section id="why" className={cn(shell, 'scroll-mt-20 pt-24 sm:pt-32')}>
      <div data-reveal className={cn(soft, 'grid gap-8 p-7 sm:p-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-14 lg:p-14')}>
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#15803d]">Why Seltra exists.</p>
          <h2 className={cn(heading, 'mt-4')}>“Commerce is becoming autonomous and AI-first.”</h2>
        </div>
        <div className="lg:border-l lg:border-black/10 lg:pl-14">
          <p className="text-[15.5px] leading-[1.75] text-[#3d433f]">
            Most small and medium businesses (SMEs) still run on a patchwork of DMs, spreadsheets, and disconnected tools selling through Instagram, taking orders on WhatsApp, tracking inventory in a notebook, with no real storefront and no way to scale past one person doing everything manually. Going from &quot;I sell things online&quot; to &quot;I run an online business&quot; has always required a developer, a designer, and weeks of setup. We built Seltra so that gap closes to one sentence.
          </p>
          <div className="mt-7 flex items-center gap-3">
            <img src="/seltra/william.png" alt="William" width={48} height={48} loading="lazy" className="h-12 w-12 rounded-full object-cover" />
            <div>
              <p className="text-[15px] font-semibold text-[#141815]">William</p>
              <p className="text-[13px] text-[#6b716d]">Co-Founder @ Seltra</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

// ─── Feedback ─────────────────────────────────────────────────────────────────
const customerQuotes = [
  {
    quote: 'I described the brand and had a live storefront the same afternoon. Payments were already on.',
    name: "Kem's Outlet",
    role: 'Fashion merchant',
    avatar: '/seltra/kems-outlet.jpg',
  },
  {
    quote: 'We went from WhatsApp orders to a real checkout without rebuilding anything ourselves.',
    name: 'De-Yogo Bar',
    role: 'Food & drink',
    avatar: '/seltra/deyogo-bar.jpg',
  },
  {
    quote: 'Seltra keeps the store updated. I focus on customers, not the admin work.',
    name: 'Favera',
    role: 'Retail merchant',
    avatar: '/seltra/favera.jpeg',
  },
]

function Feedback() {
  return (
    <section id="testimonials" className={cn(shell, 'scroll-mt-20 py-24 sm:py-32')}>
      <SectionHead eyebrow="Merchant feedback" title="What customers say about Seltra." />
      <div className="mt-10 grid gap-5 md:grid-cols-3">
        {customerQuotes.map((item, index) => (
          <figure key={item.name} data-reveal style={{ ['--reveal-delay' as string]: `${index * 90}ms` }} className="flex flex-col justify-between gap-6 rounded-[28px] bg-[#13271c] p-7 text-white transition-transform duration-300 hover:-translate-y-1 motion-reduce:transition-none">
            <blockquote className="text-[16px] leading-relaxed text-white/90">“{item.quote}”</blockquote>
            <figcaption className="flex items-center gap-3">
              <img src={item.avatar} alt="" width={40} height={40} loading="lazy" className="h-10 w-10 rounded-full object-cover" />
              <span>
                <span className="block text-[14px] font-semibold">{item.name}</span>
                <span className="block text-[12.5px] text-white/55">{item.role}</span>
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────
export default function LandingPage() {
  return (
    <div className="landing-page min-h-screen">
      <SiteHeader transparentTop />
      <Hero />
      <div className="bg-[#fcfbf8]">
        <Showcase />
        <HowItWorks />
        <Platform />
        <Traction />
        <WhySeltra />
        <Feedback />
      </div>
      <PromptCTA />
      <SiteFooter />
    </div>
  )
}
