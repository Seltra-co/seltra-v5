import type { ReactNode } from 'react'
import { BackgroundMark } from '@/components/marketing/BackgroundMark'
import { SiteFooter } from '@/components/marketing/SiteFooter'
import { SiteHeader } from '@/components/marketing/SiteHeader'
import { COMPANY_ADDRESS, COMPANY_NAME, CONTACT_EMAIL, LEGAL_UPDATED } from '@/lib/company'

export type LegalSection = {
  heading: string
  /** One paragraph, or several. */
  body?: string | string[]
  /** Bullet points shown after the paragraphs. */
  list?: string[]
  /** Short note shown after the list. */
  note?: string
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
}

export function LegalPage({
  title,
  lead,
  sections,
  updated = LEGAL_UPDATED,
  contactTitle = 'Contact us',
  contactNote,
  numbered = true,
  children,
}: {
  title: string
  lead: string
  sections: LegalSection[]
  updated?: string
  contactTitle?: string
  contactNote?: string
  numbered?: boolean
  children?: ReactNode
}) {
  return (
    <div className="site-dark relative min-h-screen overflow-hidden">
      <SiteHeader dark />
      <BackgroundMark tone="dark" className="left-0 top-24 w-[240px] sm:top-28 sm:w-[340px] lg:w-[460px]" />

      <main className="relative z-10 mx-auto max-w-3xl px-5 pb-24 pt-36 sm:px-6 sm:pt-44">
        <h1 className="text-[2.5rem] font-semibold tracking-[-0.04em] sm:text-[3.4rem]">
          {title}
          <span className="text-[#4ade80]">.</span>
        </h1>
        <p className="landing-menu mt-4 text-[13px] text-white/45">Last updated {updated}</p>
        <p className="mt-6 text-[16px] leading-relaxed text-white/75 sm:text-lg">{lead}</p>

        {sections.length > 4 && (
          <nav aria-label="On this page" className="site-dark-card mt-10 rounded-[1.5rem] p-5 sm:p-6">
            <p className="landing-menu text-[12px] font-medium uppercase tracking-[0.14em] text-white/45">On this page</p>
            <ol className="mt-3 grid gap-x-8 gap-y-1.5 text-[14px] sm:grid-cols-2">
              {sections.map((section, index) => (
                <li key={section.heading}>
                  <a href={`#${slug(section.heading)}`} className="text-white/65 transition-colors hover:text-[#4ade80]">
                    {numbered ? `${index + 1}. ` : ''}
                    {section.heading}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        )}

        <div className="mt-12 space-y-10">
          {sections.map((section, index) => {
            const paragraphs = Array.isArray(section.body) ? section.body : section.body ? [section.body] : []
            return (
              <section key={section.heading} id={slug(section.heading)} data-reveal className="scroll-mt-28">
                <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
                  {numbered ? <span className="mr-2 text-white/35">{index + 1}.</span> : null}
                  {section.heading}
                </h2>
                {paragraphs.map((paragraph) => (
                  <p key={paragraph} className="mt-3 text-[15px] leading-relaxed text-white/65 sm:text-base">
                    {paragraph}
                  </p>
                ))}
                {section.list && (
                  <ul className="mt-3 space-y-2 text-[15px] leading-relaxed text-white/65 sm:text-base">
                    {section.list.map((item) => (
                      <li key={item} className="flex gap-3">
                        <span aria-hidden className="mt-[0.7em] h-1 w-1 shrink-0 rounded-full bg-[#4ade80]" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {section.note && <p className="mt-3 text-[15px] leading-relaxed text-white/65 sm:text-base">{section.note}</p>}
              </section>
            )
          })}

          {children}

          <section data-reveal className="site-dark-card rounded-[1.5rem] p-6 sm:p-7">
            <h2 className="text-lg font-semibold">{contactTitle}</h2>
            {contactNote && <p className="mt-2 text-[14px] leading-relaxed text-white/60">{contactNote}</p>}
            <a href={`mailto:${CONTACT_EMAIL}`} className="mt-2 inline-block text-[15px] text-[#4ade80] hover:underline">
              {CONTACT_EMAIL}
            </a>
            <p className="mt-3 text-[13px] leading-relaxed text-white/45">
              {COMPANY_NAME}, {COMPANY_ADDRESS}
            </p>
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  )
}
