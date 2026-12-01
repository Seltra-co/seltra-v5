import type { Metadata } from 'next'
import { LegalPage, type LegalSection } from '@/components/marketing/LegalPage'
import { CONTACT_EMAIL } from '@/lib/company'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Report Abuse',
  description: 'Report a Seltra store or domain that is illegal, fraudulent, infringing or harmful.',
  path: '/legal/report-abuse',
})

const sections: LegalSection[] = [
  {
    heading: 'What to report',
    list: [
      'Scams, fake shops, non-delivery or impersonation of a person or brand.',
      'Counterfeit or stolen goods, or content that infringes your copyright or trademark.',
      'Illegal, dangerous or prohibited products listed in our Acceptable Use Policy.',
      'Phishing, malware or spam hosted on a Seltra store or domain.',
      'Content that is hateful, threatening, exploits children, or exposes someone’s private information.',
    ],
    note: 'To report a vulnerability in Seltra itself, use Report a Security Concern instead. For an order problem with a store, contact that store first.',
  },
  {
    heading: 'What to include',
    list: [
      'The web address of the store, page or domain.',
      'What the problem is and why you believe it breaks the law or our policy.',
      'Screenshots, order numbers, payment receipts or links that support your report.',
      'For infringement: what you own, where the original is, and your contact details. Reports about intellectual property must be made in good faith.',
      'Your name and a way to reach you. Reports can be made without a name, but we may not be able to follow up.',
    ],
  },
  {
    heading: 'What happens next',
    body: [
      'We review every report. Where the content is clearly illegal or dangerous, we act quickly: we may remove it, disable the store or domain, pause payouts, and report it to the authorities and payment partners. In other cases we ask the merchant to respond first.',
      'We will tell you the outcome where we can. We do not share your details with the merchant unless you ask us to or the law requires it. If you think we got it wrong, reply to our message and we will look again.',
    ],
  },
  {
    heading: 'Emergencies',
    body: 'If someone is in immediate danger, call the emergency line (112) or the Ghana Police Service (191) first. For online fraud you can also report to the Ghana Police CID Cybercrime Unit or the Cyber Security Authority.',
  },
]

export default function ReportAbusePage() {
  const body = encodeURIComponent('Store or domain address:\n\nWhat is wrong:\n\nEvidence (links, screenshots, receipts):\n\nYour name and contact details (optional):\n')
  return (
    <LegalPage
      title="Report Abuse"
      lead="Help us keep Seltra stores honest and safe. Tell us about any store or domain that breaks the law or our Acceptable Use Policy."
      sections={sections}
      numbered={false}
      contactTitle="Send your report"
      contactNote="Email the details below and we will review it."
    >
      <section data-reveal>
        <a
          href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Abuse report')}&body=${body}`}
          className="landing-menu inline-flex h-10 items-center rounded-full bg-white px-5 text-[14px] font-medium text-black transition-colors hover:bg-white/90"
        >
          Write an abuse report
        </a>
      </section>
    </LegalPage>
  )
}
