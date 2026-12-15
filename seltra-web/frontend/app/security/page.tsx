import type { Metadata } from 'next'
import Link from 'next/link'
import { Atom, BrainCircuit, CreditCard, Eye, Globe, KeyRound, Lock, ShieldCheck, Boxes } from 'lucide-react'
import { BackgroundMark } from '@/components/marketing/BackgroundMark'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { SiteHeader } from '@/components/marketing/SiteHeader'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Security',
  description: 'How Seltra protects your store, your customers and your data.',
  path: '/security',
})

const controls = [
  { icon: Lock, title: 'Encrypted everywhere', text: 'Every connection to Seltra and to your store uses HTTPS. Data held by our database and storage providers is encrypted at rest.' },
  { icon: KeyRound, title: 'Protected sign-in', text: 'Passwords are stored only as salted hashes, never in plain text. Sessions are verified on the server and sign-in attempts are rate limited.' },
  { icon: Boxes, title: 'Isolated stores', text: 'Each store is built and previewed in its own isolated workspace, so one merchant’s code and files are kept apart from another’s.' },
  { icon: CreditCard, title: 'Payments stay with licensed providers', text: 'Card and mobile-money details go directly to our payment partners. Seltra never stores your customers’ card numbers or wallet PINs.' },
  { icon: BrainCircuit, title: 'You control AI use', text: 'We do not sell your content. Your chats help improve our AI by default, Pro members can turn that off in Settings, and your customers’ data is never used for training.' },
  { icon: Atom, title: 'Post-quantum encryption in transit', text: 'Connections to Seltra and to every store use TLS 1.3 with hybrid post-quantum key exchange (X25519 + ML-KEM-768), so traffic recorded today cannot be decrypted by a future quantum computer. Older browsers fall back to classical encryption automatically.' },
  { icon: Globe, title: 'Protected at the edge', text: 'Stores are served through a global edge network with built-in DDoS protection and a web application firewall, and our own services rate limit every sensitive action, from sign-in to payment checks.' },
  { icon: Eye, title: 'Monitored and reviewed', text: 'We watch for abuse, fraud and unusual activity, limit access to production data to the people who need it, and review reports quickly.' },
]

const faqs = [
  { q: 'Where is my data stored?', a: 'In the cloud, with reputable infrastructure providers that offer encryption and strong access controls. Seltra is based in Ghana; some processing happens in other regions. Our Privacy Policy explains transfers.' },
  { q: 'Does Seltra see my customers’ payment details?', a: 'No. Payments are taken by our licensed payment partners. We receive the result of a payment, such as paid or failed, but not the card number or wallet PIN.' },
  { q: 'Can other merchants see my store or data?', a: 'No. Stores and their files are separated per workspace and access is checked on the server for every request.' },
  { q: 'Is Seltra independently tested?', a: 'Yes. We run security testing on the platform and are working towards independent security certification. We will share updates here as they are completed.' },
  { q: 'What does post-quantum ready mean?', a: 'Encrypted traffic can be recorded now and decrypted years later once quantum computers are powerful enough. Seltra negotiates hybrid X25519 + ML-KEM-768 key exchange, the approach recommended for the transition to post-quantum cryptography, so your sessions stay private against that threat while remaining compatible with every modern browser.' },
  { q: 'How do I protect my own account?', a: 'Use a long, unique password, never share it, and log out on shared devices. Tell us immediately if you think someone else has access.' },
]

export default function SecurityPage() {
  return (
    <div className="site-dark relative min-h-screen overflow-hidden">
      <SiteHeader dark />
      <BackgroundMark tone="dark" className="left-0 top-24 w-[240px] sm:top-28 sm:w-[340px] lg:w-[460px]" />

      <main className="relative z-10 mx-auto max-w-4xl px-5 pb-24 pt-36 sm:px-6 sm:pt-44">
        <p className="landing-menu inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.05] px-3.5 py-1.5 text-[12px] text-white/75">
          <ShieldCheck className="h-3.5 w-3.5 text-[#4ade80]" />
          Secured by Seltra
        </p>
        <h1 className="mt-6 text-[2.5rem] font-semibold tracking-[-0.04em] sm:text-[3.4rem]">
          Your store is protected by design<span className="text-[#4ade80]">.</span>
        </h1>
        <p className="mt-6 max-w-2xl text-[16px] leading-relaxed text-white/75 sm:text-lg">
          Merchants trust Seltra with their business, and their customers trust it with their money. Here is how we keep both safe.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/legal/report-security" className="landing-menu inline-flex h-10 items-center rounded-full bg-white px-5 text-[14px] font-medium text-black transition-colors hover:bg-white/90">
            Report a security concern
          </Link>
          <Link href="/privacy" className="landing-menu inline-flex h-10 items-center rounded-full border border-white/15 px-5 text-[14px] font-medium text-white/85 transition-colors hover:bg-white/[0.07]">
            Read our Privacy Policy
          </Link>
        </div>

        <SecurityBadge />

        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {controls.map(({ icon: Icon, title, text }) => (
            <section key={title} data-reveal className="site-dark-card rounded-[1.25rem] p-5">
              <Icon className="h-5 w-5 text-[#4ade80]" />
              <h2 className="mt-4 text-[16px] font-semibold">{title}</h2>
              <p className="mt-1.5 text-[14px] leading-relaxed text-white/60">{text}</p>
            </section>
          ))}
        </div>

        <section className="mt-16" data-reveal>
          <h2 className="text-2xl font-semibold tracking-tight">Questions about security</h2>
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

        <section className="site-dark-card mt-10 rounded-[1.5rem] p-6 sm:p-7" data-reveal>
          <h2 className="text-lg font-semibold">Found something?</h2>
          <p className="mt-2 text-[14px] leading-relaxed text-white/60">
            We welcome responsible reports from researchers and merchants. Tell us privately and we will acknowledge it within three working days.
          </p>
          <Link href="/legal/report-security" className="mt-3 inline-block text-[14px] text-[#4ade80] hover:underline">How to report a security concern</Link>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}

const badgeFacts = [
  { label: 'Key exchange', value: 'X25519 + ML-KEM-768' },
  { label: 'Protocol', value: 'TLS 1.3, HTTPS only' },
  { label: 'Fallback', value: 'Classical X25519' },
]

function SecurityBadge() {
  return (
    <section aria-label="Seltra security badge" className="relative mt-12 overflow-hidden rounded-[1.5rem] border border-[#4ade80]/25 bg-[linear-gradient(135deg,rgba(22,163,74,0.18),rgba(15,118,110,0.08)_55%,rgba(255,255,255,0.02))] p-6 sm:p-7">
      <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[#4ade80]/20 blur-3xl" />
      <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center">
        <div className="flex items-center gap-4">
          <span className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-[#0b1f16] shadow-[0_0_0_1px_rgba(74,222,128,0.35),0_0_32px_-6px_rgba(74,222,128,0.6)]">
            <ShieldCheck className="h-8 w-8 text-[#4ade80]" />
            <span className="absolute -bottom-1.5 -right-1.5 rounded-full bg-[#4ade80] px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-[#0b1f16]">PQ</span>
          </span>
          <div>
            <p className="text-[12px] font-medium uppercase tracking-[0.16em] text-[#4ade80]">Secure by design</p>
            <p className="mt-1 text-[1.25rem] font-semibold leading-tight tracking-[-0.02em]">Post-quantum ready</p>
            <p className="mt-1 text-[13px] text-white/60">Hybrid post-quantum encryption on every connection.</p>
          </div>
        </div>
        <dl className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
          {badgeFacts.map((fact) => (
            <div key={fact.label} className="rounded-xl border border-white/10 bg-black/20 px-3.5 py-2.5">
              <dt className="text-[11px] text-white/45">{fact.label}</dt>
              <dd className="mt-0.5 text-[13px] font-medium text-white/90">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
