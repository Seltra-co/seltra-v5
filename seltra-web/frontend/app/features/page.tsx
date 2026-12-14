import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight, Check } from 'lucide-react'
import { Aurora } from '@/components/marketing/Aurora'
import { InsightsVisual, InvoiceVisual, PhotoFeedVisual, PromptVisual, type FeedName } from '@/components/marketing/FeatureVisuals'
import { PromptCTA } from '@/components/marketing/PromptCTA'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { SiteHeader } from '@/components/marketing/SiteHeader'
import { publicPhoto } from '@/lib/public-asset'
import { pageMeta } from '@/lib/seo'
import { cn } from '@/lib/utils'

export const metadata: Metadata = pageMeta({
  title: 'Features',
  description: 'Payments, orders, insights, invoices, domains and edits by prompt — one platform, not six tabs.',
  path: '/features',
})

type Visual =
  | { kind: 'photo'; photo: string; feed: FeedName }
  | { kind: 'insights' }
  | { kind: 'invoice' }
  | { kind: 'prompt' }

type Feature = {
  eyebrow: string
  lead: string
  accent: string
  body: string[]
  points: string[]
  visual: Visual
}

const features: Feature[] = [
  {
    eyebrow: 'Payments',
    lead: 'Collect',
    accent: 'Payments',
    body: [
      'Accept cards and mobile money from day one, with payouts straight to your account.',
      'Take card and mobile money payments where available, and see when each payment comes through so you know which orders are ready to fulfil.',
    ],
    points: ['Cards and mobile money at checkout', 'Every payment confirmed in real time', 'Payouts straight to your account'],
    visual: { kind: 'photo', photo: '/seltra/features/payments', feed: 'payments' },
  },
  {
    eyebrow: 'Operations',
    lead: 'Products &',
    accent: 'Orders',
    body: [
      'Get stock updates, automated order tracking and smooth deliveries from one place.',
      'Get stock updates, send customers automatic order emails, and manage deliveries from the same place, so you can focus on getting orders out the door.',
    ],
    points: ['Live stock levels and low-stock alerts', 'Automatic order emails to customers', 'Deliveries tracked from paid to delivered'],
    visual: { kind: 'photo', photo: '/seltra/features/orders', feed: 'orders' },
  },
  {
    eyebrow: 'Analytics',
    lead: 'Sales &',
    accent: 'Insights',
    body: [
      'See what is selling, where customers come from and how revenue moves, without building reports.',
      'See how much you sold, how many orders came in and what you spent. Review sales, inventory and expenses together to spot your busiest weeks and make better decisions about what to restock.',
    ],
    points: ['Sales, orders and expenses side by side', 'Your busiest weeks at a glance', 'Restock suggestions before you sell out'],
    visual: { kind: 'insights' },
  },
  {
    eyebrow: 'Billing',
    lead: 'Invoices &',
    accent: 'Receipts',
    body: [
      'Every sale produces a clean, branded receipt, and invoices go out automatically.',
      'Create and share invoices when customers need to pay, then send receipts to confirm the sale. Keep a record of every transaction, so it is easy to look up a purchase or answer a customer’s question later.',
    ],
    points: ['Branded invoices, shared in seconds', 'Receipts sent the moment a sale is paid', 'A searchable record of every transaction'],
    visual: { kind: 'invoice' },
  },
  {
    eyebrow: 'AI builder',
    lead: 'Change',
    accent: 'by Asking',
    body: [
      'Describe a new banner, sale or layout in plain words and Seltra updates your store.',
      'Tell Seltra what you sell and how you want your shop to feel. It drafts your branding, writes your storefront copy and builds your catalogue. If something is not quite right, describe what you would like to change.',
    ],
    points: ['Branding drafted for you', 'Storefront copy written in your voice', 'Your catalogue built and edited by asking'],
    visual: { kind: 'prompt' },
  },
  {
    eyebrow: 'Trust',
    lead: 'Domain &',
    accent: 'Security',
    body: [
      'Your own domain, SSL secured by design.',
      'Connect your own domain so customers find your store at a web address that matches your brand. Built-in security helps protect your storefront while you keep the address your customers know.',
    ],
    points: ['Your own domain, connected in minutes', 'SSL on every page, included', 'Built-in protection, always on'],
    visual: { kind: 'photo', photo: '/seltra/features/domain', feed: 'domain' },
  },
]

function FeatureVisual({ visual }: { visual: Visual }) {
  switch (visual.kind) {
    case 'photo':
      return <PhotoFeedVisual src={publicPhoto(visual.photo)} feed={visual.feed} />
    case 'insights':
      return <InsightsVisual />
    case 'invoice':
      return <InvoiceVisual />
    case 'prompt':
      return <PromptVisual />
  }
}

function FeatureCard({ feature, index }: { feature: Feature; index: number }) {
  const reversed = index % 2 === 1
  const [intro, detail] = feature.body
  return (
    <article data-reveal className="site-dark-card rounded-[1.5rem] p-6 pb-8 text-white sm:rounded-[1.75rem] sm:p-8 lg:p-11">
      <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-14">
        <div className={cn('flex flex-col', reversed && 'lg:order-2')}>
          <p className="text-[12px] font-medium uppercase tracking-[0.16em] text-white/45">{feature.eyebrow}</p>
          <h2 className="mt-3 text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] sm:text-[2rem]">
            {feature.lead} <span className="text-[#4ade80]">{feature.accent}</span>
          </h2>
          <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-white/80 sm:text-base">{intro}</p>
          {detail && <p className="mt-3 max-w-lg text-[14px] leading-relaxed text-white/60 sm:text-[15px]">{detail}</p>}
          <ul className="mt-6 max-w-lg divide-y divide-white/10 border-y border-white/10">
            {feature.points.map((point) => (
              <li key={point} className="flex items-center gap-3 py-3 text-[14px] text-white/85">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#4ade80]/15 text-[#4ade80]">
                  <Check className="h-3 w-3" strokeWidth={3} />
                </span>
                {point}
              </li>
            ))}
          </ul>
          <Link
            href="/apply"
            className="group mt-6 inline-flex w-fit items-center gap-1.5 text-[14px] font-medium text-[#4ade80] transition-colors hover:text-[#86efac]"
          >
            Start selling with Seltra
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
        <div className={cn('w-full', reversed && 'lg:order-1')}>
          <FeatureVisual visual={feature.visual} />
        </div>
      </div>
    </article>
  )
}

export default function FeaturesPage() {
  return (
    <div className="landing-page min-h-screen">
      <SiteHeader transparentTop />

      <section className="px-3 sm:px-6">
        <div className="landing-hero-wash is-panel relative mx-auto flex min-h-[560px] max-w-[1400px] items-center justify-center overflow-hidden rounded-b-[2rem] px-5 pb-16 pt-32 sm:h-[88svh] sm:max-h-[860px] sm:rounded-b-[2.5rem] sm:pb-20 sm:pt-28">
          <Aurora tone="hero" />
          <div className="relative z-10 mx-auto max-w-2xl text-center">
            <h1 className="text-balance text-[2.1rem] font-semibold leading-[1.12] tracking-[-0.035em] text-neutral-950">
              <span className="text-[#16a34a]">One platform,</span> not six tabs.
            </h1>
            <p className="text-balance mx-auto mt-3 max-w-xl text-[15px] leading-relaxed text-neutral-600 sm:text-base">
              Payments, orders, insights, invoices and your domain all live in one place, and you can change any of it just by asking.
            </p>
            <Link href="/apply" className="btn btn-primary mt-7">
              Get started <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      <section className="relative px-3 pb-8 pt-6 sm:px-6 sm:pt-8">
        <div className="mx-auto flex max-w-[1400px] flex-col gap-5 sm:gap-7">
          {features.map((feature, index) => (
            <FeatureCard key={feature.accent} feature={feature} index={index} />
          ))}
        </div>
      </section>

      <PromptCTA />
      <SiteFooter />
    </div>
  )
}
