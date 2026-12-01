import type { Metadata } from 'next'
import { LegalPage, type LegalSection } from '@/components/marketing/LegalPage'
import { CONTACT_EMAIL } from '@/lib/company'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Report a Security Concern',
  description: 'How to responsibly report a vulnerability or security issue in Seltra.',
  path: '/legal/report-security',
})

const sections: LegalSection[] = [
  {
    heading: 'Report it to us first',
    body: 'If you believe you have found a vulnerability in Seltra, thank you. Please email us the details and give us a reasonable chance to fix it before you share it publicly. We take every report seriously.',
  },
  {
    heading: 'What helps us most',
    list: [
      'A clear description of the issue and the impact you think it has.',
      'Step-by-step instructions, a proof of concept, or screenshots so we can reproduce it.',
      'The address, page or API involved, and the date and time you tested.',
      'Your contact details so we can ask questions and tell you when it is fixed.',
    ],
  },
  {
    heading: 'Our commitments',
    list: [
      'We will acknowledge your report within three working days.',
      'We will investigate, keep you informed and tell you when the issue is resolved.',
      'We will not take legal action against researchers who act in good faith and follow the guidelines below.',
      'With your permission, we will credit you once the fix is live.',
    ],
  },
  {
    heading: 'Guidelines',
    body: 'Please act in good faith:',
    list: [
      'Only test against accounts and stores you own or have permission to use.',
      'Do not access, change, copy or delete other people’s data. Stop and tell us as soon as you reach data that is not yours.',
      'Do not run denial-of-service attacks, spam, social engineering or physical attacks against our people or providers.',
      'Do not publicly disclose the issue until we have confirmed it is fixed or 90 days have passed with no response from us.',
    ],
    note: 'Findings from automated scanners with no demonstrated impact, missing best-practice headers on their own, and issues in third-party services we do not control are generally out of scope. We do not currently run a paid bounty programme.',
  },
  {
    heading: 'Data incidents and account takeovers',
    body: 'If you think your own Seltra account has been accessed by someone else, change your password and email us straight away so we can secure it.',
  },
]

export default function ReportSecurityPage() {
  const body = encodeURIComponent('Summary of the issue:\n\nSteps to reproduce:\n\nImpact:\n\nYour name and contact details:\n')
  return (
    <LegalPage
      title="Report a Security Concern"
      lead="Found a vulnerability or something that looks unsafe? Tell us privately and we will fix it quickly."
      sections={sections}
      numbered={false}
      contactTitle="Send a security report"
      contactNote="Please do not include real customer data in your report."
    >
      <section data-reveal>
        <a
          href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Security report')}&body=${body}`}
          className="landing-menu inline-flex h-10 items-center rounded-full bg-white px-5 text-[14px] font-medium text-black transition-colors hover:bg-white/90"
        >
          Write a security report
        </a>
      </section>
    </LegalPage>
  )
}
