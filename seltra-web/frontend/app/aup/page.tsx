import type { Metadata } from 'next'
import { LegalPage, type LegalSection } from '@/components/marketing/LegalPage'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Acceptable Use Policy',
  description: 'What you can and cannot sell or publish with a Seltra store.',
  path: '/aup',
})

const sections: LegalSection[] = [
  {
    heading: 'Purpose',
    body: 'This policy keeps Seltra safe and trustworthy for merchants, their customers and the payment partners we rely on. It is part of the Terms of Service and applies to every store, domain, product listing, message and piece of content created or published through Seltra.',
  },
  {
    heading: 'What Seltra is for',
    body: 'Seltra is for lawful commerce: physical goods, digital products, services, food and groceries, fashion, beauty, electronics, crafts and agricultural produce, sold to customers in Ghana and around the world. If you are not sure whether your business fits, email us before you build.',
  },
  {
    heading: 'Prohibited products and services',
    body: 'You may not use Seltra to sell, advertise or facilitate:',
    list: [
      'anything illegal in Ghana or in the country where your customers are, or that needs a licence you do not hold;',
      'counterfeit, stolen or pirated goods, forged documents, or goods that infringe intellectual property;',
      'weapons, ammunition and explosives; illegal drugs and drug paraphernalia; and tobacco, vaping, cannabis and alcohol without the licences the law requires;',
      'unregistered or unlicensed medicines, medical devices and health claims, including products regulated by the Food and Drugs Authority that are not approved;',
      'gambling, betting, lotteries and games of chance;',
      'adult sexual content and services, or anything involving the exploitation or abuse of children, which we report to the authorities;',
      'investment, lending, forex, crypto, "get-rich-quick", pyramid or multi-level marketing schemes, and any financial service for which you are not licensed by the Bank of Ghana, the Securities and Exchange Commission or another regulator;',
      'hate content, harassment, threats or content that promotes violence;',
      'wildlife, endangered species products, protected timber, minerals or gold traded without the permits the law requires;',
      'malware, phishing, credential harvesting, spam services, or tools designed to defraud or surveil people;',
      'personal data of others obtained without a lawful basis.',
    ],
  },
  {
    heading: 'Restricted: needs our approval first',
    body: 'These need written approval from us before you sell them: regulated or licensed professional services, supplements and cosmetics making health claims, event ticketing for events you do not run, and resale of third-party digital goods. Write to us with details and we will tell you what we need.',
  },
  {
    heading: 'Honest selling',
    list: [
      'Describe your goods accurately, show real prices and fees, and say how long delivery takes.',
      'Do not post fake reviews, fake testimonials or false stock or scarcity claims.',
      'Do not impersonate another business, brand, person or Seltra.',
      'Honour your refund and return commitments and answer customer complaints promptly.',
      'Review AI-generated product text and images before you publish; you remain responsible for them.',
    ],
  },
  {
    heading: 'Platform conduct',
    list: [
      'Do not attempt to access other merchants’ data, stores or accounts, or test our security without permission (see Report a Security Concern for responsible disclosure).',
      'Do not overload, scrape or disrupt Seltra or its infrastructure, or evade rate limits and suspensions.',
      'Do not use Seltra to process payments for another business without our written approval.',
      'Do not create multiple accounts to get around limits, bans or fees.',
      'Comply with sanctions and export control laws that apply to you.',
    ],
  },
  {
    heading: 'Domains',
    body: 'Domains registered or connected through Seltra must not be used for phishing, malware, spam, infringement or other illegal activity, and must not be confusingly similar to someone else’s trademark in bad faith. See the Domain Registration Terms.',
  },
  {
    heading: 'Enforcement',
    body: [
      'If we find or are told of a breach, we may remove content or listings, disable a domain or store, pause payouts while we investigate, refund affected buyers, suspend or close the account, and report the matter to the authorities, payment partners or affected parties. We may act immediately where the risk is serious, and we will explain why when it is lawful to do so.',
      'If you think we made a mistake, email us with your account details and we will review it.',
    ],
  },
  {
    heading: 'Reporting a violation',
    body: 'If you see a Seltra store that breaks this policy, use the Report Abuse page in the footer Legal menu. Include the store address, what the problem is and any evidence you have.',
  },
]

export default function AupPage() {
  return (
    <LegalPage
      title="Acceptable Use Policy"
      lead="Seltra is built for honest, lawful commerce. These are the products, content and behaviour that are not allowed on the platform, and what happens when the rules are broken."
      sections={sections}
      contactTitle="Questions about what you can sell"
    />
  )
}
