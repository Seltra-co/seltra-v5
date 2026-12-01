import type { Metadata } from 'next'
import { LegalPage, type LegalSection } from '@/components/marketing/LegalPage'
import { COMPANY_ADDRESS, COMPANY_NAME, CONTACT_EMAIL } from '@/lib/company'
import { pageMeta } from '@/lib/seo'

export const metadata: Metadata = pageMeta({
  title: 'Privacy Policy',
  description: 'How Seltra collects, uses, shares and protects personal data, and the rights you have under Ghana’s Data Protection Act.',
  path: '/privacy',
})

const sections: LegalSection[] = [
  {
    heading: 'Who we are and what this covers',
    body: [
      `${COMPANY_NAME} ("Seltra", "we", "us"), ${COMPANY_ADDRESS}, is the data controller for personal data we collect about people who visit our website, create a Seltra account or apply for a role with us. We process personal data under the Data Protection Act, 2012 (Act 843) of Ghana and, for people in the European Economic Area and the United Kingdom, the GDPR and UK GDPR where they apply.`,
      'When you run a store on Seltra, you are the controller of the personal data of your own customers (their names, contact details and orders). In that case we act as your processor: we handle that data only to provide the Services and on your instructions. This policy explains both roles.',
    ],
  },
  {
    heading: 'Personal data we collect',
    list: [
      'Account data: your name, email address, phone number, password (stored only as a salted hash), country, and the business details you give us.',
      'Verification data: where needed to enable payments, payouts or domains, identity and business details such as your Ghana Card or other ID number, business registration and tax details.',
      'Store and content data: the prompts, chats, files, images, product catalogue, store settings and published content you create with Seltra.',
      'Customer and order data (as processor): your customers’ names, delivery details, contact information and order history held in your store.',
      'Billing data: your plan, invoices and payment status. Card and mobile-money details are collected by our payment providers, not stored by Seltra.',
      'Technical and usage data: IP address, device and browser type, pages and features used, error logs and security events.',
      'Communications: messages you send to support, job applications, and your email and notification preferences.',
    ],
  },
  {
    heading: 'How we use personal data and our legal bases',
    body: 'We use personal data only for specific purposes and always on one of the lawful grounds set out in the Data Protection Act:',
    list: [
      'To provide the Services, run your store, build with AI and process orders (performance of our contract with you).',
      'To verify identity, prevent fraud and money laundering, and meet tax, accounting and regulatory duties (legal obligation).',
      'To keep Seltra secure, fix bugs, enforce our terms and improve the product (our legitimate interests, balanced against your rights).',
      'To send service messages such as receipts, security alerts and build notifications (contract and legitimate interests).',
      'To send product news and offers (consent or, where the law allows, legitimate interests). You can opt out at any time with the unsubscribe link or in Settings.',
      'To improve our AI models, only if you have left the setting on in your account. It is your choice and you can turn it off at any time.',
    ],
  },
  {
    heading: 'AI and your content',
    body: [
      'To build and edit your store, we send your prompts and relevant store content to AI model providers that run the models on our behalf. We choose providers that process this data to deliver the response and are contractually restricted in how they use it.',
      'We do not sell your content or your customers’ data. We do not use your customers’ data to train AI models. Whether your own chats and sessions may be used to improve Seltra’s AI is controlled by the setting in Settings, and the default and your choice are respected from the moment you change it.',
    ],
  },
  {
    heading: 'Who we share data with',
    body: 'We share personal data only where needed, with:',
    list: [
      'Service providers and sub-processors that help us run Seltra: cloud hosting and storage, database, content delivery and security, AI model providers, email delivery and domain registrars and registries.',
      'Payment providers such as Moolre and Paystack, and banks and mobile-money operators, to process payments and settlements.',
      'Verification and fraud-prevention partners, where required to enable payments or comply with law.',
      'Professional advisers, auditors and insurers under duties of confidentiality.',
      'Regulators, courts and law enforcement, where the law requires it or to protect people from harm.',
      'A buyer or successor, if Seltra is involved in a merger, acquisition or sale of assets. We will tell you before your data becomes subject to a different policy.',
    ],
    note: 'We do not sell personal data, and no advertising network is given access to your account or store data.',
  },
  {
    heading: 'Domains you register through Seltra',
    body: 'If you register a custom domain, the registrar and the registry for that domain need your contact details to register it. Registry and ICANN rules may require that some details exist in a registration record. Where the registry allows it, we use privacy or redaction services so your details are not shown in public lookups.',
  },
  {
    heading: 'International transfers',
    body: 'Seltra is based in Ghana, but our providers operate globally, so your data may be processed in other countries, including the United States and the European Union. Where we transfer personal data out of Ghana, we do so in line with the Data Protection Act and use contractual and technical safeguards so it stays protected. For transfers from the EEA or UK we use recognised mechanisms such as standard contractual clauses where required.',
  },
  {
    heading: 'How long we keep data',
    list: [
      'Account and store data: for as long as your account is open, and deleted or anonymised within a reasonable period after you close it.',
      'Billing, tax and verification records: for the period the law requires, usually six years.',
      'Security and server logs: for a short period, usually up to 12 months, unless needed to investigate an incident.',
      'Marketing preferences: until you opt out, and a record of the opt-out afterwards so we honour it.',
      'Job applications: up to 12 months unless you ask us to remove them sooner or we hire you.',
    ],
  },
  {
    heading: 'How we protect data',
    body: 'We use encryption in transit (HTTPS/TLS) and encryption at rest with our hosting providers, hashed passwords, role-based access with least privilege, isolated build environments for each store, monitoring and rate limiting. No system is perfectly secure. If a breach is likely to put your rights at risk, we will notify the Data Protection Commission and affected people as the Data Protection Act requires. See our Security page for more detail.',
  },
  {
    heading: 'Cookies and similar technologies',
    body: 'We use essential cookies to keep you signed in and your account safe, and optional cookies only with your permission. You can change your choice any time from Cookie Settings in the footer. Our Cookie Policy lists what we use.',
  },
  {
    heading: 'Your rights',
    body: 'Under the Data Protection Act, 2012 (Act 843) you have the right to:',
    list: [
      'ask whether we hold personal data about you and get a copy;',
      'ask us to correct inaccurate or incomplete data;',
      'ask us to delete data we no longer need or have no lawful basis to keep;',
      'object to processing, including processing for direct marketing, and to decisions made only by automated means that significantly affect you;',
      'withdraw consent you have given, at any time, without affecting what happened before;',
      'where GDPR applies, ask for a portable copy of your data and restrict how it is used.',
    ],
    note: `To use a right, email ${CONTACT_EMAIL} from the address on your account. We will verify your identity and respond within 30 days. If your request concerns a store customer’s data, we may pass it to the merchant who is the controller. You can complain to the Data Protection Commission of Ghana (dataprotection.org.gh) if you think we have mishandled your data, and we would appreciate the chance to fix it first.`,
  },
  {
    heading: 'If you are a merchant',
    body: 'You must tell your customers what you collect and why, have a lawful basis for it, register with the Data Protection Commission where the Act requires you to, keep it secure, and respond to your customers’ requests. Seltra gives you tools to export and delete store data. If you use Seltra to process data in breach of the law, we may suspend your store.',
  },
  {
    heading: 'Children',
    body: 'Seltra is for adults and businesses. We do not knowingly collect personal data from anyone under 18 and we will delete it if we learn we have. If you believe a child has given us data, please contact us.',
  },
  {
    heading: 'Links to other sites',
    body: 'Seltra stores and our pages may link to other websites. They have their own privacy practices, and this policy does not cover them.',
  },
  {
    heading: 'Changes to this policy',
    body: 'We will update this policy when our practices or the law change. For material changes we will notify you by email or in the dashboard at least 30 days beforehand, and we will change the "last updated" date at the top.',
  },
]

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      lead="We only collect the personal data we need to run your store and keep Seltra safe, we never sell it, and you stay in control. This policy follows Ghana’s Data Protection Act and global privacy standards."
      sections={sections}
      contactTitle="Privacy and data protection contact"
      contactNote="Questions, requests and complaints about personal data go to our data protection contact."
    />
  )
}
