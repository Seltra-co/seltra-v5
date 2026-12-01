import type { Metadata } from 'next'
import Link from 'next/link'
import { BadgeCheck, CreditCard, Globe2, LifeBuoy, Rocket, ShieldAlert, UserCog } from 'lucide-react'
import { BackgroundMark } from '@/components/marketing/BackgroundMark'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { SiteHeader } from '@/components/marketing/SiteHeader'
import { CONTACT_EMAIL, mailto } from '@/lib/company'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Support',
  description: 'Help for Seltra merchants in Ghana and around the world: getting started, payments, domains and your account.',
  path: '/support',
})

const topics = [
  { icon: Rocket, title: 'Getting started', text: 'Describe your business, review your AI-built store, then publish it.', subject: 'Help getting started' },
  { icon: CreditCard, title: 'Payments & payouts', text: 'Accepting mobile money and cards, fees, settlement and refunds.', subject: 'Help with payments' },
  { icon: Globe2, title: 'Domains', text: 'Buying, connecting or moving a custom domain for your store.', subject: 'Help with a domain' },
  { icon: UserCog, title: 'Account & billing', text: 'Your plan, invoices, password, email and account deletion.', subject: 'Help with my account' },
  { icon: BadgeCheck, title: 'Verification', text: 'Identity and business checks needed to turn on payments.', subject: 'Help with verification' },
  { icon: ShieldAlert, title: 'Report a problem', text: 'Abuse, scams or a security concern.', href: '/legal/report-abuse' },
]

const faqs = [
  { q: 'How do I publish my store?', a: 'Open your project in the dashboard, review the preview, then use Publish. Your store goes live on a Seltra subdomain straight away, and you can add a custom domain later.' },
  { q: 'Which payment methods can my customers use?', a: 'Customers in Ghana can pay with mobile money and cards through our payment partners. Available methods depend on your country and verification status, and they are shown in your dashboard.' },
  { q: 'When do I get paid?', a: 'Settlement happens through our payment partners, net of fees and any refunds or disputes. Timing depends on the method and your verification status. Your dashboard shows each payout.' },
  { q: 'My AI build stopped or looks wrong. What now?', a: 'Open the same project and send "continue" to resume. If something is still wrong, describe what you expected and the agent will fix it. If it keeps failing, email us with the project name.' },
  { q: 'How do I connect a custom domain?', a: 'Go to Settings, then Domains. You can register a new domain or connect one you own. DNS records are added for you, and the domain usually goes live within minutes to a few hours.' },
  { q: 'How do I cancel or delete my account?', a: 'Cancel your plan any time in Settings, then Billing. To delete your account and data, use Settings, then Account. Billing and tax records we must keep by law are retained for the period the law requires.' },
]

export default function SupportPage() {
  return (
    <div className="site-dark relative min-h-screen overflow-hidden">
      <SiteHeader dark />
      <BackgroundMark tone="dark" className="left-0 top-24 w-[240px] sm:top-28 sm:w-[340px] lg:w-[460px]" />

      <main className="relative z-10 mx-auto max-w-4xl px-5 pb-24 pt-36 sm:px-6 sm:pt-44">
        <h1 className="text-[2.5rem] font-semibold tracking-[-0.04em] sm:text-[3.4rem]">
          How can we help<span className="text-[#4ade80]">?</span>
        </h1>
        <p className="mt-6 max-w-2xl text-[16px] leading-relaxed text-white/75 sm:text-lg">
          Support for Seltra merchants, in Ghana and anywhere you sell. Pick a topic or write to us and a person will reply.
        </p>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {topics.map(({ icon: Icon, title, text, subject, href }) => (
            <a
              key={title}
              href={href ?? mailto(subject ?? title)}
              className="site-dark-card group rounded-[1.25rem] p-5 transition-transform duration-200 hover:-translate-y-0.5"
            >
              <Icon className="h-5 w-5 text-[#4ade80]" />
              <h2 className="mt-4 text-[16px] font-semibold">{title}</h2>
              <p className="mt-1.5 text-[14px] leading-relaxed text-white/60">{text}</p>
            </a>
          ))}
        </div>

        <section className="mt-16" data-reveal>
          <h2 className="text-2xl font-semibold tracking-tight">Common questions</h2>
          <div className="mt-5 divide-y divide-white/10 overflow-hidden rounded-[1.25rem] border border-white/10 bg-white/[0.03]">
            {faqs.map((item) => (
              <details key={item.q} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-medium marker:hidden">
                  {item.q}
                  <span aria-hidden className="text-white/40 transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="mt-2.5 text-[14px] leading-relaxed text-white/65">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="mt-16 grid gap-4 sm:grid-cols-2" data-reveal>
          <div className="site-dark-card rounded-[1.25rem] p-6">
            <p className="landing-menu text-[12px] font-medium uppercase tracking-[0.14em] text-[#4ade80]">Local · Ghana</p>
            <h2 className="mt-2 text-lg font-semibold">Support in Ghana</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-white/60">
              Based in Accra. We help with mobile-money payments, Ghana Card and business verification, GRA and VAT questions on your sales, and delivery set-up.
            </p>
            <a href={mailto('Support request: Ghana')} className="mt-4 inline-block text-[14px] text-[#4ade80] hover:underline">{CONTACT_EMAIL}</a>
            <p className="mt-1 text-[12px] text-white/40">Typical reply: within one working day (GMT, Monday to Friday)</p>
          </div>
          <div className="site-dark-card rounded-[1.25rem] p-6">
            <p className="landing-menu text-[12px] font-medium uppercase tracking-[0.14em] text-[#4ade80]">Global</p>
            <h2 className="mt-2 text-lg font-semibold">Support everywhere else</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-white/60">
              Selling to customers abroad or running Seltra from another country? Write to us for help with international cards, currencies, domains and your account.
            </p>
            <a href={mailto('Support request: Global')} className="mt-4 inline-block text-[14px] text-[#4ade80] hover:underline">{CONTACT_EMAIL}</a>
            <p className="mt-1 text-[12px] text-white/40">Typical reply: within two working days</p>
          </div>
        </section>

        <section className="site-dark-card mt-10 rounded-[1.5rem] p-6 sm:p-7" data-reveal>
          <div className="flex items-start gap-3">
            <LifeBuoy className="mt-0.5 h-5 w-5 shrink-0 text-[#4ade80]" />
            <div>
              <h2 className="text-lg font-semibold">Still stuck?</h2>
              <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[14px] leading-relaxed text-white/65">
                <li>Check Settings in your dashboard for anything marked as needing action, such as verification or billing.</li>
                <li>Ask the Seltra agent in your project. It can fix most build and content problems.</li>
                <li>
                  Email <a href={mailto('Support request')} className="text-[#4ade80] hover:underline">{CONTACT_EMAIL}</a> from your account email, with your store name and what you expected to happen.
                </li>
              </ol>
              <p className="mt-4 text-[13px] text-white/45">
                Please never send passwords or full card numbers. For safety issues see <Link href="/legal/report-security" className="text-[#4ade80] hover:underline">Report a Security Concern</Link>.
              </p>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
