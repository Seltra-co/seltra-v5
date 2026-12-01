import type { Metadata } from 'next'
import { LegalPage, type LegalSection } from '@/components/marketing/LegalPage'
import { COMPANY_ADDRESS, COMPANY_NAME } from '@/lib/company'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Terms of Service',
  description: 'The terms for creating and operating an AI-generated online store on Seltra.',
  path: '/terms',
})

const sections: LegalSection[] = [
  {
    heading: 'About these terms',
    body: [
      `These Terms of Service ("Terms") are a legally binding agreement between you and ${COMPANY_NAME}, a company registered in Ghana with its office at ${COMPANY_ADDRESS} ("Seltra", "we", "us"). They cover the Seltra website, dashboard, AI store builder, hosted storefronts, custom domains, payment tools and everything else we provide (together, the "Services").`,
      'By creating an account or using the Services you accept these Terms, the Acceptable Use Policy, the Privacy Policy and the Cookie Policy, which form part of this agreement. If you use Seltra for a business, you confirm you can bind that business. If you do not agree, do not use the Services.',
    ],
  },
  {
    heading: 'Who can use Seltra',
    list: [
      'You must be at least 18 years old, or the age of majority where you live, and able to enter a binding contract.',
      'Seltra is for business use. You are the seller of record for the goods and services sold through your store.',
      'You must give accurate registration details, keep them up to date, and tell us promptly if they change.',
      'You are responsible for your login details and for everything done under your account. Tell us at once if you think your account has been accessed without permission.',
      'We may ask for identity or business verification (for example a Ghana Card, business registration or tax details) before enabling payments, payouts or domains.',
    ],
  },
  {
    heading: 'What Seltra provides',
    body: 'Seltra uses artificial intelligence to help you plan, design, build, publish and manage an online store. You describe your business; our AI agents generate store content, product listings, images and code that you can review, edit and publish. We also offer hosting for your store, optional custom domains, and tools to take orders and payments. Features may change as the product develops, and some may be offered as beta or experimental.',
  },
  {
    heading: 'AI-generated content',
    body: [
      'AI output can be wrong, incomplete, similar to other output, or unsuitable for your market. You are responsible for reviewing everything before you publish it, including product descriptions, prices, claims about your goods, images and legal text.',
      'You must not rely on AI output as legal, tax, medical or financial advice. Generating a result may use your plan allowance or credits whether or not you keep it.',
    ],
  },
  {
    heading: 'Your content and your data',
    body: [
      'You own the content you provide (such as your brand, product details and images) and the stores and output you create with Seltra, subject to the rights of any third parties in underlying materials and models. We own the Services, our software and our trademarks.',
      'You give us a worldwide, non-exclusive licence to host, copy, process, display and transmit your content only as needed to provide, secure and improve the Services and to comply with law. We do not sell your data. Whether your chats and sessions may be used to improve our AI is controlled by the setting in your account, which you can change at any time.',
      'You are the controller of the personal data of your own customers. You must have a lawful basis to collect it, publish a privacy notice on your store, and handle it in line with the Data Protection Act, 2012 (Act 843) and other applicable law. Our Privacy Policy explains how we handle that data on your behalf.',
    ],
  },
  {
    heading: 'Acceptable use',
    body: 'You must use Seltra lawfully and in line with our Acceptable Use Policy. In particular, you must not:',
    list: [
      'sell or promote anything illegal, counterfeit, fraudulent or prohibited by the Acceptable Use Policy;',
      'upload content that infringes someone else’s rights or that is hateful, abusive, sexually exploitative or defamatory;',
      'probe, scan or test the security of the Services, bypass limits, or interfere with other merchants;',
      'scrape, resell, reverse engineer or copy the Services, or use output to build a competing product;',
      'use the Services to send spam, host malware or phish.',
    ],
  },
  {
    heading: 'Payments, orders and payouts',
    body: [
      'Payments from your customers are processed by licensed third-party payment providers such as Moolre and Paystack. We are a technology provider, not a bank or payment institution, and we do not hold your funds. Provider terms apply to the payment flow, and you agree to them when you enable payments.',
      'A platform fee applies to each transaction as shown in your dashboard at the time of the sale, together with any fees charged by the payment provider. Settlement is net of fees, refunds, chargebacks and any amounts you owe. We, or the provider, may delay or withhold settlement while we investigate fraud, a dispute or a legal order.',
      'You are responsible for your prices, taxes (including VAT and income tax), delivery, refunds, returns and customer service, and for honouring your own terms with your customers.',
    ],
  },
  {
    heading: 'Plans, subscriptions and refunds',
    body: [
      'Seltra offers a free plan and paid plans. Paid plans are billed in advance, in the currency and at the price shown when you subscribe, and renew automatically for the same period until you cancel. You can cancel from Settings at any time; cancellation takes effect at the end of the paid period.',
      'Fees are non-refundable except where the law requires a refund or we say otherwise in writing. Prices are shown inclusive or exclusive of taxes as stated at checkout. If we change a price we will tell you before the next renewal.',
    ],
  },
  {
    heading: 'Domains and subdomains',
    body: 'Your store may be published on a Seltra subdomain or on a custom domain you register or connect through us. Seltra subdomains remain our property and may be reclaimed for abuse or non-payment. Custom domains are registered under the Domain Registration Terms.',
  },
  {
    heading: 'Intellectual property and takedowns',
    body: 'We respect intellectual property and expect you to. If you believe content on a Seltra store infringes your rights or is illegal, report it using the Report Abuse page. We may remove or disable content or stores that appear to infringe or break the law, and we may close the accounts of repeat infringers.',
  },
  {
    heading: 'Suspension and termination',
    body: [
      'You can stop using Seltra and delete your account at any time from Settings. We may suspend or end your access, remove a store, or withhold payouts immediately if we reasonably believe you have broken these Terms, put others at risk, committed fraud, or we are required to by law or a regulator. Where it is reasonable and lawful we will tell you why and give you a chance to fix the problem.',
      'After termination we delete or anonymise your data in line with the Privacy Policy, except where we must keep it by law. Clauses that by their nature should survive (ownership, payments owed, liability, disputes) will survive.',
    ],
  },
  {
    heading: 'Availability and third parties',
    body: 'We work to keep Seltra available, but we do not promise uninterrupted or error-free service. The Services depend on third parties such as cloud hosting, AI model providers, domain registries, mobile-money operators and payment providers. We are not responsible for their failures, though we will help you resolve problems where we can.',
  },
  {
    heading: 'Disclaimers',
    body: 'To the extent the law allows, the Services and all AI output are provided "as is" and "as available", without warranties of any kind, including fitness for a particular purpose, accuracy and non-infringement. Nothing in these Terms removes rights you have under Ghanaian law that cannot be excluded.',
  },
  {
    heading: 'Limitation of liability',
    body: [
      'To the extent the law allows, we are not liable for indirect or consequential loss, loss of profit, revenue, goodwill or data, or for the actions of your customers or payment providers.',
      'Our total liability to you for any claim relating to the Services is limited to the fees you paid to Seltra in the twelve months before the event that gave rise to the claim. Nothing in these Terms limits liability for fraud, death or personal injury caused by negligence, or anything else that cannot be limited by law.',
    ],
  },
  {
    heading: 'Indemnity',
    body: 'You agree to defend and compensate us against claims, losses and costs arising from your store, your content, your goods and services, your breach of these Terms or the law, or your handling of your customers’ data.',
  },
  {
    heading: 'Governing law and disputes',
    body: [
      'These Terms are governed by the laws of the Republic of Ghana. If a dispute arises, please contact us first so we can try to resolve it informally.',
      'If we cannot, the parties will attempt mediation in Accra under the Alternative Dispute Resolution Act, 2010 (Act 798). Any dispute not resolved that way will be decided by the courts of Ghana, which have exclusive jurisdiction, except that either party may seek urgent relief from any competent court. Nothing here limits any right you have to complain to a Ghanaian regulator, including the Data Protection Commission.',
    ],
  },
  {
    heading: 'Changes to these terms',
    body: 'We may update these Terms as Seltra and the law evolve. For material changes we will give at least 30 days’ notice by email or in the dashboard, unless a shorter period is needed for legal or security reasons. If you keep using Seltra after the change takes effect, you accept the new Terms. If you do not agree, you can close your account before then.',
  },
  {
    heading: 'General',
    body: 'These Terms, with the policies they refer to, are the entire agreement between you and Seltra for the Services. If a provision is unenforceable, the rest still applies. Our not enforcing a right is not a waiver. You may not transfer your rights without our consent; we may transfer ours as part of a merger or sale of the business. We may give notices by email, in the dashboard or on this site. Nothing in these Terms creates a partnership or agency between us.',
  },
]

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      lead="Seltra helps merchants create and run AI-generated online stores. These are the rules for using it, the responsibilities on both sides, and how disputes are handled under Ghanaian law."
      sections={sections}
      contactTitle="Questions about these terms"
    />
  )
}
