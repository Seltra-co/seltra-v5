import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { Aurora } from '@/components/marketing/Aurora'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { SiteHeader } from '@/components/marketing/SiteHeader'

// Never indexed, and the requested address is never echoed back into the page.
export const metadata: Metadata = {
  title: 'Page not found',
  robots: { index: false, follow: false },
}

const destinations = [
  { href: '/features', label: 'Features', text: 'Payments, orders, invoices and more' },
  { href: '/#showcase', label: 'Showcase', text: 'Stores merchants built with Seltra' },
  { href: '/support', label: 'Support', text: 'Help with your account or store' },
]

export default function NotFound() {
  return (
    <div className="landing-page min-h-screen">
      <SiteHeader transparentTop />
      <section className="px-3 sm:px-6">
        <div className="landing-hero-wash is-panel relative mx-auto flex min-h-[620px] max-w-[1400px] items-center justify-center overflow-hidden rounded-b-[2rem] px-5 pb-16 pt-32 sm:min-h-[80svh] sm:rounded-b-[2.5rem]">
          <Aurora tone="hero" />
          <div className="relative z-10 mx-auto max-w-xl text-center">
            <p className="landing-menu text-[13px] font-medium tracking-[0.2em] text-[#16a34a]">404</p>
            <h1 className="mt-3 text-balance text-[2.4rem] font-semibold leading-[1.08] tracking-[-0.04em] text-neutral-950 sm:text-[3rem]">
              This page isn&apos;t <span className="text-[#16a34a]">here.</span>
            </h1>
            <p className="mx-auto mt-4 max-w-md text-[15px] leading-relaxed text-neutral-600 sm:text-base">
              The link may be old or mistyped. Everything else on Seltra is right where you left it.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link href="/" className="btn btn-primary">
                Back to Seltra <ArrowRight className="h-4 w-4" />
              </Link>
              <Link href="/dashboard" className="btn btn-secondary">Go to your dashboard</Link>
            </div>
            <div className="mt-12 grid gap-3 text-left sm:grid-cols-3">
              {destinations.map((item) => (
                <Link key={item.href} href={item.href} className="site-chip group rounded-2xl px-4 py-3.5 transition-transform hover:-translate-y-0.5">
                  <span className="flex items-center justify-between text-[14px] font-semibold text-neutral-900">
                    {item.label}
                    <ArrowRight className="h-3.5 w-3.5 text-neutral-400 transition-transform group-hover:translate-x-0.5 group-hover:text-[#16a34a]" />
                  </span>
                  <span className="mt-0.5 block text-[12.5px] leading-snug text-neutral-500">{item.text}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>
      <SiteFooter />
    </div>
  )
}
