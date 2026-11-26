//seltra-web/frontend/app/careers/[slug]/apply/assessment/page.tsx
'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { CheckCircle2, Clock, Download, Loader2 } from 'lucide-react'
import { z } from 'zod'
import { toast } from 'sonner'
import { CareersShell } from '@/components/marketing/CareersShell'
import { getJob } from '@/lib/jobs'
import { CAREERS_API_BASE, readCandidate } from '@/lib/careers'
import { cn } from '@/lib/utils'

const DAYS = 7

const link = z.string().trim().url('Enter a full link, starting with https://').max(500)
const schema = z.object({
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email').max(255),
  repo_url: link,
  design_note_url: link,
  walkthrough_url: z.union([z.literal(''), link]),
  hours_spent: z.string().trim().min(1, 'Tell us roughly how long it took').max(20),
  ai_disclosure: z.string().trim().min(10, 'Tell us which AI tools you used and how - or say "none"').max(2000),
  notes: z.string().trim().max(3000).optional(),
})
type FormState = z.infer<typeof schema>
type Errors = Partial<Record<keyof FormState, string>>

const input =
  'h-12 w-full rounded-xl border bg-white/[0.04] px-4 text-[15px] text-white placeholder:text-white/30 outline-none transition-colors focus:border-[#4ade80]/70 focus:ring-2 focus:ring-[#4ade80]/15'

export default function AssessmentPage() {
  const params = useParams<{ slug: string }>()
  const job = getJob(params.slug)
  const assessment = job?.assessment

  const [name, setName] = useState('')
  const [due, setDue] = useState<string | null>(null)
  const [data, setData] = useState<FormState>({ email: '', repo_url: '', design_note_url: '', walkthrough_url: '', hours_spent: '', ai_disclosure: '', notes: '' })
  const [errors, setErrors] = useState<Errors>({})
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    const candidate = readCandidate(params.slug)
    if (!candidate) return
    setName(candidate.name)
    setData((current) => ({ ...current, email: candidate.email }))
    const deadline = new Date(candidate.at + DAYS * 24 * 60 * 60 * 1000)
    setDue(deadline.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }))
  }, [params.slug])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setData((current) => ({ ...current, [key]: value }))
    setErrors((current) => (current[key] ? { ...current, [key]: undefined } : current))
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (loading || !job) return
    const parsed = schema.safeParse(data)
    if (!parsed.success) {
      const next: Errors = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof FormState
        if (!next[key]) next[key] = issue.message
      }
      setErrors(next)
      toast.error('A few fields need your attention.')
      return
    }
    setLoading(true)
    try {
      const res = await fetch(`${CAREERS_API_BASE}/api/v5/careers/assessments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...parsed.data, name, role_slug: job.slug, role_title: job.title }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof json.message === 'string' ? json.message : 'Submission failed')
      setDone(true)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (error) {
      toast.error(
        error instanceof Error && error.message !== 'Failed to fetch'
          ? error.message
          : `We could not submit. Please try again, or email ${assessment?.submitTo ?? 'seltra.commerce@gmail.com'}.`,
      )
    } finally {
      setLoading(false)
    }
  }

  if (!job || !assessment) {
    return (
      <CareersShell marks={false}>
        <main className="relative z-10 mx-auto max-w-xl px-5 pb-24 pt-40 text-center">
          <h1 className="text-3xl font-semibold tracking-tight">
            No assessment <span className="text-[#4ade80]">for this role yet.</span>
          </h1>
          <p className="mt-4 text-white/60">We will follow up by email with next steps.</p>
          <Link href="/careers" className="btn btn-lg btn-primary mt-8">Back to careers</Link>
        </main>
      </CareersShell>
    )
  }

  if (done) {
    return (
      <CareersShell marks={false}>
        <main className="relative z-10 mx-auto max-w-2xl px-5 pb-24 pt-40 text-center sm:pt-48">
          <CheckCircle2 className="mx-auto h-10 w-10 text-[#4ade80]" />
          <h1 className="mt-6 text-balance text-[2rem] font-semibold tracking-[-0.035em] sm:text-[2.6rem]">
            Assessment <span className="text-[#4ade80]">submitted.</span>
          </h1>
          <p className="mx-auto mt-4 max-w-lg text-[16px] leading-relaxed text-white/65">
            Thank you{name ? `, ${name.split(' ')[0]}` : ''}. The founding team will read your repository and design note
            and come back to you by email, normally within a week. If we go ahead, the next step is a walkthrough where
            you talk us through your decisions.
          </p>
          <Link href="/careers" className="btn btn-lg btn-glass-dark mt-9">Back to careers</Link>
        </main>
      </CareersShell>
    )
  }

  const firstName = name.split(' ')[0]
  const outline = [
    ...assessment.parts.map((part, i) => ({ id: `part-${i + 1}`, label: part.title.split(' - ')[0] })),
    { id: 'deliverables', label: 'Deliverables' },
    { id: 'rubric', label: 'How we score it' },
    { id: 'submit', label: 'Submit' },
  ]

  return (
    <CareersShell marks={false}>
      <main className="relative z-10 mx-auto max-w-[1100px] px-5 pb-24 pt-28 sm:px-8 sm:pt-36">
        <div className="flex items-center gap-2 text-[#4ade80]">
          <CheckCircle2 className="h-5 w-5" />
          <p className="text-[14px] font-medium">Application received</p>
        </div>
        <h1 className="mt-4 max-w-3xl text-balance text-[2rem] font-semibold leading-[1.1] tracking-[-0.035em] sm:text-[2.6rem]">
          {firstName ? `Thanks, ${firstName}. ` : ''}Here is your <span className="text-[#4ade80]">technical assessment.</span>
        </h1>
        <p className="mt-5 max-w-2xl text-[16px] leading-relaxed text-white/70">{assessment.instructions}</p>

        <div className="mt-12 grid gap-10 lg:grid-cols-[minmax(0,1fr)_260px] lg:gap-16">
          <div className="min-w-0 space-y-14">
            <div className="site-dark-card flex flex-wrap items-center gap-x-8 gap-y-3 rounded-2xl p-5 text-[14px] text-white/75 sm:p-6">
              <span className="flex items-center gap-2"><Clock className="h-4 w-4 text-[#4ade80]" /> {assessment.timeframe}</span>
              {due && <span className="text-white/55">Suggested deadline: <span className="text-white/90">{due}</span></span>}
            </div>

            <Block title="Ground rules">
              <ul className="space-y-3">
                {assessment.rules.map((rule) => (
                  <li key={rule} className="flex gap-3"><Dot /> <span>{rule}</span></li>
                ))}
              </ul>
            </Block>

            {assessment.parts.map((part, index) => (
              <section key={part.title} id={`part-${index + 1}`} className="scroll-mt-28">
                <h2 className="text-xl font-semibold tracking-tight sm:text-[1.6rem]">{part.title}</h2>
                <p className="mt-3 text-[15px] leading-relaxed text-white/70 sm:text-base">{part.summary}</p>
                <h3 className="mt-6 text-[13px] font-medium uppercase tracking-wide text-[#4ade80]">Requirements</h3>
                <ol className="mt-3 space-y-3">
                  {part.requirements.map((req, i) => (
                    <li key={req} className="flex gap-3 text-[15px] leading-relaxed text-white/75">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold text-white">{i + 1}</span>
                      <span>{req}</span>
                    </li>
                  ))}
                </ol>
                <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                  <h3 className="text-[13px] font-medium uppercase tracking-wide text-white/50">What we will test</h3>
                  <ul className="mt-3 space-y-2.5">
                    {part.weTest.map((item) => (
                      <li key={item} className="flex gap-3 text-[14.5px] leading-relaxed text-white/70"><Dot /> <span>{item}</span></li>
                    ))}
                  </ul>
                </div>
                {index === 0 && assessment.resources.map((resource) => (
                  <a key={resource.href} href={resource.href} download className="mt-5 flex items-center gap-4 rounded-2xl border border-[#4ade80]/30 bg-[#4ade80]/[0.06] p-4 transition-colors hover:bg-[#4ade80]/10">
                    <Download className="h-5 w-5 shrink-0 text-[#4ade80]" />
                    <span className="min-w-0">
                      <span className="block font-mono text-[14px] text-white">{resource.label}</span>
                      <span className="block text-[13px] text-white/55">{resource.note}</span>
                    </span>
                  </a>
                ))}
              </section>
            ))}

            <section id="deliverables" className="scroll-mt-28">
              <h2 className="text-xl font-semibold tracking-tight sm:text-[1.6rem]">What to submit</h2>
              <ul className="mt-4 space-y-3 text-[15px] leading-relaxed text-white/75">
                {assessment.deliverables.map((item) => (
                  <li key={item} className="flex gap-3"><Dot /> <span>{item}</span></li>
                ))}
              </ul>
            </section>

            <section id="rubric" className="scroll-mt-28">
              <h2 className="text-xl font-semibold tracking-tight sm:text-[1.6rem]">How we score it</h2>
              <div className="mt-5 divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.02]">
                {assessment.rubric.map((row) => (
                  <div key={row.label} className="grid grid-cols-[56px_1fr] items-baseline gap-4 px-5 py-4">
                    <span className="text-[1.35rem] font-semibold tabular-nums text-[#4ade80]">{row.weight}%</span>
                    <div>
                      <p className="font-medium">{row.label}</p>
                      <p className="mt-0.5 text-[14px] text-white/55">{row.note}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section id="submit" className="scroll-mt-28">
              <h2 className="text-xl font-semibold tracking-tight sm:text-[1.6rem]">Submit your work</h2>
              <p className="mt-3 text-[15px] text-white/60">
                You can submit once you are ready. Make sure any private links are shared with us.
              </p>
              <form onSubmit={submit} noValidate className="site-dark-card mt-6 space-y-6 rounded-[1.5rem] p-6 sm:p-8">
                <Field label="Your email" hint="The one you applied with." error={errors.email} required>
                  <input type="email" className={cn(input, errors.email ? 'border-red-400/70' : 'border-white/10')} value={data.email} onChange={(e) => set('email', e.target.value)} autoComplete="email" />
                </Field>
                <Field label="Repository link" hint="Parts 1 and 2, with the README." error={errors.repo_url} required>
                  <input className={cn(input, errors.repo_url ? 'border-red-400/70' : 'border-white/10')} value={data.repo_url} onChange={(e) => set('repo_url', e.target.value)} inputMode="url" placeholder="https://github.com/you/seltra-assessment" />
                </Field>
                <Field label="Design note link" hint="Part 3, as Markdown or PDF." error={errors.design_note_url} required>
                  <input className={cn(input, errors.design_note_url ? 'border-red-400/70' : 'border-white/10')} value={data.design_note_url} onChange={(e) => set('design_note_url', e.target.value)} inputMode="url" placeholder="https://" />
                </Field>
                <Field label="Walkthrough recording" hint="Up to 10 minutes. Optional if you included a written walkthrough in your repository." error={errors.walkthrough_url}>
                  <input className={cn(input, errors.walkthrough_url ? 'border-red-400/70' : 'border-white/10')} value={data.walkthrough_url} onChange={(e) => set('walkthrough_url', e.target.value)} inputMode="url" placeholder="https://" />
                </Field>
                <Field label="Approximate hours spent" error={errors.hours_spent} required>
                  <input className={cn(input, 'sm:max-w-[200px]', errors.hours_spent ? 'border-red-400/70' : 'border-white/10')} value={data.hours_spent} onChange={(e) => set('hours_spent', e.target.value)} inputMode="decimal" placeholder="e.g. 7" />
                </Field>
                <Field label="AI-tool disclosure" hint="Which tools you used, and for what. Write &quot;none&quot; if you used none." error={errors.ai_disclosure} required>
                  <textarea className={cn(input, 'h-auto min-h-[110px] resize-y py-3 leading-relaxed', errors.ai_disclosure ? 'border-red-400/70' : 'border-white/10')} value={data.ai_disclosure} onChange={(e) => set('ai_disclosure', e.target.value)} />
                </Field>
                <Field label="Anything else we should know?" hint="Assumptions you made, what you cut, what you are least sure about.">
                  <textarea className={cn(input, 'h-auto min-h-[110px] resize-y py-3 leading-relaxed', 'border-white/10')} value={data.notes ?? ''} onChange={(e) => set('notes', e.target.value)} />
                </Field>
                <button type="submit" disabled={loading} className="btn btn-lg btn-primary disabled:opacity-60">
                  {loading ? <><Loader2 className="h-4 w-4 animate-spin" /> Submitting...</> : 'Submit assessment'}
                </button>
              </form>
            </section>
          </div>

          <aside className="hidden lg:block">
            <nav aria-label="Assessment sections" className="sticky top-28 border-l border-white/10 pl-5">
              <p className="mb-3 text-[12px] text-white/45">On this page</p>
              <ul className="space-y-2.5 text-[14px]">
                {outline.map((item) => (
                  <li key={item.id}><a href={`#${item.id}`} className="text-white/60 transition-colors hover:text-[#4ade80]">{item.label}</a></li>
                ))}
              </ul>
            </nav>
          </aside>
        </div>
      </main>
    </CareersShell>
  )
}

function Dot() {
  return <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#4ade80]" />
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-xl font-semibold tracking-tight sm:text-[1.6rem]">{title}</h2>
      <div className="mt-4 text-[15px] leading-relaxed text-white/75 sm:text-base">{children}</div>
    </section>
  )
}

function Field({ label, hint, required, error, children }: { label: string; hint?: string; required?: boolean; error?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div>
        <label className="text-[14.5px] font-medium text-white/90">
          {label}{required && <span className="ml-0.5 text-[#4ade80]">*</span>}
        </label>
        {hint && <p className="mt-1 text-[13px] leading-snug text-white/45">{hint}</p>}
      </div>
      {children}
      {error && <p role="alert" className="text-[13px] text-red-300">{error}</p>}
    </div>
  )
}
