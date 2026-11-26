//seltra-web/frontend/app/careers/[slug]/page.tsx
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, Lock } from 'lucide-react'
import { CareersShell, RoleFacts, roleFacts } from '@/components/marketing/CareersShell'
import { JOBS, getJob } from '@/lib/jobs'
import { pageMeta } from '@/lib/seo'

export function generateStaticParams() {
  return JOBS.map((job) => ({ slug: job.slug }))
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const job = getJob(slug)
  if (!job) {
    return pageMeta({
      title: 'Role not found',
      description: 'This Seltra role is not available.',
      path: `/careers/${slug}`,
      index: false,
    })
  }
  return pageMeta({
    title: job.title,
    description: job.summary,
    path: `/careers/${job.slug}`,
    index: job.status === 'open',
  })
}

const primaryButton = 'btn btn-lg btn-primary'
const outlineButton = 'btn btn-lg btn-glass-dark'
const CONTACT = 'seltra.commerce@gmail.com'

export default async function CareerDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const job = getJob(slug)

  if (!job) {
    return (
      <CareersShell>
        <main className="relative z-10 mx-auto max-w-3xl px-5 pb-24 pt-40 text-center">
          <h1 className="text-3xl font-semibold tracking-tight">
            Role <span className="text-[#4ade80]">not found.</span>
          </h1>
          <Link href="/careers" className={`${primaryButton} mt-8`}>Back to careers</Link>
        </main>
      </CareersShell>
    )
  }

  const isClosed = job.status === 'closed'
  const applyHref = `/careers/${job.slug}/apply`
  const [firstWord, ...rest] = job.title.split(' ')

  return (
    <CareersShell>
      <main className="relative z-10 mx-auto max-w-[1100px] px-5 pb-20 pt-32 sm:px-8 sm:pt-40">
        <Link href="/careers" className="landing-menu inline-flex items-center gap-1.5 text-[13px] text-white/55 transition-colors hover:text-[#4ade80]">
          <ArrowLeft className="h-3.5 w-3.5" /> All roles
        </Link>

        <header className="mt-6 max-w-3xl">
          <p className="text-[13px] font-medium text-[#4ade80]">{job.team} / {job.department}</p>
          <h1 className="mt-3 text-balance text-[2.1rem] font-semibold leading-[1.08] tracking-[-0.04em] sm:text-[2.9rem]">
            {firstWord} <span className="text-[#4ade80]">{rest.join(' ')}</span>
          </h1>
          <p className="mt-5 text-[16px] leading-relaxed text-white/70 sm:text-lg">{job.summary}</p>
        </header>

        <div className="mt-12 grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-16">
          <article className="min-w-0 space-y-12">
            {isClosed && (
              <div className="site-dark-card flex gap-4 rounded-[1.5rem] p-6 sm:p-7">
                <Lock className="mt-1 h-5 w-5 shrink-0 text-white/50" />
                <div>
                  <p className="font-semibold">This role is closed.</p>
                  <p className="mt-1.5 text-sm leading-relaxed text-white/65">{job.closedNote}</p>
                  <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                    <Link href="/careers#roles" className={outlineButton}>See open roles</Link>
                    <a href={`mailto:${CONTACT}?subject=Seltra%20General%20interest`} className={primaryButton}>
                      Register interest
                    </a>
                  </div>
                </div>
              </div>
            )}

            {job.tldr && (
              <Section title="TL;DR">
                <div className="space-y-4">{job.tldr.map((p) => <p key={p}>{p}</p>)}</div>
              </Section>
            )}

            <Section title="The mission"><p>{job.mission}</p></Section>

            {job.whyNow && (
              <Section title="Why join now?">
                <div className="space-y-4">{job.whyNow.map((p) => <p key={p}>{p}</p>)}</div>
              </Section>
            )}

            {job.problems && (
              <Section title="The problems you will own">
                <p className="mb-5">Concrete examples of what lands on your desk:</p>
                <List items={job.problems} lead />
              </Section>
            )}

            <Section title={job.problems ? 'How you will work' : 'What you will own'}>
              <List items={job.responsibilities} />
            </Section>

            <Section title="What we are looking for">
              <List items={job.youAre} />
            </Section>

            {job.deepExperience && (
              <Section title="Deep experience in some of these">
                <List items={job.deepExperience} />
              </Section>
            )}

            <Section title="Nice to have"><List items={job.niceToHave} /></Section>

            {job.stack && (
              <Section title="Our tech stack">
                <dl className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.02]">
                  {job.stack.map((group) => (
                    <div key={group.label} className="grid gap-2 px-5 py-4 sm:grid-cols-[150px_1fr] sm:gap-6">
                      <dt className="text-[13px] text-white/45">{group.label}</dt>
                      <dd className="flex flex-wrap gap-2">
                        {group.items.map((item) => (
                          <span key={item} className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[13px] text-white/80">
                            {item}
                          </span>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Section>
            )}

            {job.process && (
              <Section title="How hiring works">
                <ol className="space-y-5">
                  {job.process.map((step, index) => (
                    <li key={step.title} className="flex gap-4">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-[12px] font-semibold text-neutral-900">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <div>
                        <p className="font-medium text-white">{step.title}</p>
                        <p className="mt-1 text-[15px] text-white/60">{step.detail}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </Section>
            )}

            <Section title="About your application">
              <p>
                Please apply in English. We encourage you to apply even if your title does not match - what matters is
                the scope you have owned and the things you have shipped. {job.stage}
              </p>
            </Section>

            {!isClosed && (
              <div className="flex flex-col gap-3 sm:flex-row">
                <Link href={applyHref} className={primaryButton}>
                  Apply for this role <ArrowRight className="h-4 w-4" />
                </Link>
                <a href={`mailto:${CONTACT}?subject=${encodeURIComponent(`Question: ${job.title}`)}`} className={outlineButton}>
                  Ask a question
                </a>
              </div>
            )}
          </article>

          <aside className="lg:pt-1">
            <div className="lg:sticky lg:top-28">
              <div className="site-dark-card rounded-[1.5rem] p-6">
                <RoleFacts facts={roleFacts(job)} />
                {!isClosed && (
                  <Link href={applyHref} className={`${primaryButton} mt-6 w-full`}>
                    Apply now <ArrowRight className="h-4 w-4" />
                  </Link>
                )}
              </div>
            </div>
          </aside>
        </div>
      </main>
    </CareersShell>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h2>
      <div className="mt-4 text-[15px] leading-relaxed text-white/70 sm:text-base">{children}</div>
    </section>
  )
}

function List({ items, lead = false }: { items: string[]; lead?: boolean }) {
  return (
    <ul className="space-y-3.5">
      {items.map((item) => {
        const split = lead ? item.indexOf(' - ') : -1
        return (
          <li key={item} className="flex gap-3">
            <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#4ade80]" />
            {split > 0 ? (
              <span>
                <strong className="font-medium text-white">{item.slice(0, split)}</strong> - {item.slice(split + 3)}
              </span>
            ) : (
              <span>{item}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
