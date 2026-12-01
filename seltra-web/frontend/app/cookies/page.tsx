import type { Metadata } from 'next'
import { LegalPage, type LegalSection } from '@/components/marketing/LegalPage'
import { CookieSettingsButton } from '@/components/marketing/CookieSettingsButton'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Cookie Policy',
  description: 'The cookies and similar storage Seltra uses, why, and how to change your choice.',
  path: '/cookies',
})

const sections: LegalSection[] = [
  {
    heading: 'What are cookies',
    body: 'Cookies are small files a website saves in your browser. We also use similar browser storage (such as local storage) that works the same way. They help a site remember who you are and how you like to use it.',
  },
  {
    heading: 'Essential',
    body: 'Always on. These keep you signed in, protect your account from fraud and forgery, balance load, and remember your cookie choice. Seltra cannot work safely without them, so they do not need consent under the Data Protection Act.',
    list: [
      'Sign-in session and security tokens for the dashboard.',
      'seltra_consent: records your cookie choice for 12 months.',
      'Build and workspace state that keeps your current project open.',
    ],
  },
  {
    heading: 'Preferences',
    body: 'Only if you allow them. These remember choices such as your theme, interface language, layout and notification settings so you do not have to set them again on your next visit.',
  },
  {
    heading: 'Analytics',
    body: 'Only if you allow them. These would help us understand which pages and features are useful so we can improve Seltra. We do not currently run third-party analytics or advertising trackers. If that changes, we will update this page and ask first.',
  },
  {
    heading: 'Advertising',
    body: 'Seltra does not use advertising or cross-site tracking cookies and does not sell data to advertisers.',
  },
  {
    heading: 'Your store customers',
    body: 'Stores you publish with Seltra are your own. If you add cookies, analytics or ads to your store, you are responsible for telling your customers and getting consent where the law requires it.',
  },
  {
    heading: 'Changing your choice',
    body: 'You can change or withdraw your choice at any time using the button below, or the Cookie Settings option in the footer Legal menu. You can also block or delete cookies in your browser settings, but parts of Seltra, such as staying signed in, may stop working.',
  },
]

export default function CookiePolicyPage() {
  return (
    <LegalPage
      title="Cookie Policy"
      lead="We keep cookies to a minimum. Essential cookies keep you signed in and safe; anything optional only happens if you say yes."
      sections={sections}
      contactTitle="Questions about cookies"
    >
      <section data-reveal>
        <CookieSettingsButton />
      </section>
    </LegalPage>
  )
}
