import type { Metadata } from 'next'
import { LegalPage, type LegalSection } from '@/components/marketing/LegalPage'
import { CONTACT_EMAIL } from '@/lib/company'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Report a Security Concern',
  description: 'Tell Seltra about a security issue.',
  path: '/legal/report-security',
})

const sections: LegalSection[] = [
  {
    heading: 'What to include',
    list: [
      'A clear description of the issue.',
      'The page or feature where you saw it.',
      'Steps or screenshots that help us see it ourselves.',
      'How to reach you.',
    ],
  },
]

export default function ReportSecurityPage() {
  const body = encodeURIComponent('What happened:\n\nWhere:\n\nSteps or screenshots:\n\nHow to reach you:\n')
  return (
    <LegalPage
      title="Report a Security Concern"
      lead="If you think something on Seltra is not safe, tell us. We will look into it and get back to you."
      sections={sections}
      numbered={false}
      updated=""
      contactTitle="Send your report"
    >
      <section data-reveal>
        <a
          href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Security report')}&body=${body}`}
          className="landing-menu inline-flex h-10 items-center rounded-full bg-white px-5 text-[14px] font-medium text-black transition-colors hover:bg-white/90"
        >
          Report an issue
        </a>
      </section>
    </LegalPage>
  )
}
