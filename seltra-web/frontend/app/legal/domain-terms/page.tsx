import type { Metadata } from 'next'
import { LegalPage, type LegalSection } from '@/components/marketing/LegalPage'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Domain Registration Terms',
  description: 'The terms that apply when you register, connect or transfer a custom domain through Seltra.',
  path: '/legal/domain-terms',
})

const sections: LegalSection[] = [
  {
    heading: 'Scope',
    body: 'These terms apply when you register, renew, transfer or connect a custom domain name through Seltra. They add to the Terms of Service and Acceptable Use Policy. If they conflict on domains, these terms apply.',
  },
  {
    heading: 'How domains work on Seltra',
    body: 'Seltra lets you search for a domain, register it, and point it at your store. We act as an intermediary: registrations are completed through accredited registrars and the registries that run each extension (such as .com or .co). The registrar and registry rules, including ICANN policies, apply to your domain, and by registering you agree to them.',
  },
  {
    heading: 'Availability, price and renewal',
    list: [
      'Availability and price are confirmed at checkout. A domain is not yours until registration succeeds and payment is complete.',
      'Prices are for the registration period shown and may differ between registries. Renewal prices may be higher than the first-year price.',
      'We will remind you before renewal. If you do not renew, the domain may expire, enter a grace or redemption period (sometimes with extra fees) and then be released to the public.',
      'Domain fees are paid to the registrar and registry and are non-refundable once registered, except where the registry or the law requires a refund.',
    ],
  },
  {
    heading: 'Your details and ownership',
    body: [
      'You are the registrant of record. You must give accurate and current contact details and keep them up to date. False or out-of-date details are grounds for suspension or cancellation under registry rules.',
      'Where the registry allows it, we use privacy or redaction services so your personal details are not publicly listed. Some registries require certain details to be held or disclosed, as explained in our Privacy Policy.',
      'You may move your domain to another registrar once any registry transfer lock has ended, which is usually 60 days after registration or a previous transfer. Ask us if you need the transfer code.',
    ],
  },
  {
    heading: 'Using your domain',
    body: 'You must not use a domain registered through Seltra for anything illegal or prohibited by the Acceptable Use Policy, including phishing, malware, spam, counterfeit goods or trademark infringement, and you must not register a name in bad faith to profit from someone else’s brand. Disputes about a domain name may be decided under the Uniform Domain-Name Dispute-Resolution Policy (UDRP) or the dispute policy of the registry, and you agree to be bound by them.',
  },
  {
    heading: 'DNS and technical changes',
    body: 'Seltra can manage DNS records for domains connected to your store. Changing your DNS or name servers elsewhere can take your store offline, and you are responsible for the consequences. We may change DNS records that are needed to keep your store working or secure.',
  },
  {
    heading: 'Suspension, cancellation and legal orders',
    body: 'We, the registrar or the registry may suspend, lock, transfer or cancel a domain if you break these terms or the law, if a payment fails, if there is abuse, or if required by a court, regulator or dispute decision. If your Seltra account closes, we will give you a reasonable period to transfer your domains away before they lapse.',
  },
  {
    heading: 'Our responsibility',
    body: 'We are not a registry and do not control domain availability, pricing changes or registry outages. To the extent the law allows, our liability for domain services is limited to the fees you paid us for the domain in the 12 months before the claim. Ghanaian law governs these terms, as set out in the Terms of Service.',
  },
]

export default function DomainTermsPage() {
  return (
    <LegalPage
      title="Domain Registration Terms"
      lead="Everything that applies when you buy, connect or move a custom domain for your store through Seltra."
      sections={sections}
      contactTitle="Domain questions"
    />
  )
}
