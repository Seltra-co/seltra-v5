//seltra-web/frontend/app/careers/[slug]/apply/page.tsx
'use client'

import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, CheckCircle2, FileText, Loader2, Upload, X } from 'lucide-react'
import { z } from 'zod'
import { toast } from 'sonner'
import { CareersShell, RoleFacts, roleFacts } from '@/components/marketing/CareersShell'
import { getJob } from '@/lib/jobs'
import { cn } from '@/lib/utils'

import { CANDIDATE_KEY, CAREERS_API_BASE as API_BASE } from '@/lib/careers'

const MAX_FILE_MB = 5
const YES_NO = ['Yes', 'No', 'Depends']
const HEARD = ['LinkedIn', 'X / Twitter', 'GitHub', 'Seltra website', 'A friend or colleague', 'Community or event', 'Other']

const httpUrl = z.string().trim().url('Enter a full link, starting with https://').max(500)
const optionalUrl = z.union([z.literal(''), httpUrl])
const long = (label: string, min = 40) =>
  z.string().trim().min(min, `${label} - please write at least ${min} characters`).max(3000, 'Please keep this under 3,000 characters')

const schema = z.object({
  full_name: z.string().trim().min(1, 'Full name is required').max(120),
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email').max(255),
  phone: z.string().trim().min(5, 'Phone number is required').max(40),
  location: z.string().trim().min(2, 'Tell us where you are based').max(120),
  github: httpUrl,
  linkedin: optionalUrl,
  links: z.string().trim().max(600).optional().or(z.literal('')),
  why_seltra: long('Tell us why Seltra'),
  impressive_work: long('Describe your most impressive work', 60),
  production_story: long('Describe the incident', 60),
  start_date: z.string().trim().min(1, 'Tell us when you could start').max(80),
  built_with_ai: optionalUrl,
  heard_from: z.string().optional(),
})

type FormState = z.infer<typeof schema>
type Errors = Partial<Record<keyof FormState | 'resume', string>>

const EMPTY: FormState = {
  full_name: '', email: '', phone: '', location: '', github: '', linkedin: '', links: '',
  why_seltra: '', impressive_work: '', production_story: '', start_date: '',
  built_with_ai: '', heard_from: '',
}

const input =
  'h-12 w-full rounded-xl border bg-white/[0.04] px-4 text-[15px] text-white placeholder:text-white/30 outline-none transition-colors focus:border-[#4ade80]/70 focus:ring-2 focus:ring-[#4ade80]/15'
const textarea = `${input} h-auto min-h-[150px] resize-y py-3 leading-relaxed`

export default function RoleApplyPage() {
  const router = useRouter()
  const params = useParams<{ slug: string }>()
  const slug = params.slug
  const job = getJob(slug)

  const [data, setData] = useState<FormState>(EMPTY)
  const [errors, setErrors] = useState<Errors>({})
  const [resume, setResume] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const hasAssessment = Boolean(job?.assessment)
  const formRef = useRef<HTMLFormElement>(null)

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setData((current) => ({ ...current, [key]: value }))
    setErrors((current) => (current[key] ? { ...current, [key]: undefined } : current))
  }

  const acceptFile = (file: File | null) => {
    if (!file) return setResume(null)
    if (!/\.(pdf|docx?)$/i.test(file.name)) return toast.error('Please upload a PDF or DOCX file.')
    if (file.size > MAX_FILE_MB * 1024 * 1024) return toast.error(`File too large. Max ${MAX_FILE_MB} MB.`)
    setResume(file)
    setErrors((current) => ({ ...current, resume: undefined }))
  }

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault()
    setDragging(false)
    acceptFile(event.dataTransfer.files?.[0] ?? null)
  }

  const fileToBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(file)
    })

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (loading) return
    const parsed = schema.safeParse(data)
    const next: Errors = {}
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof FormState
        if (!next[key]) next[key] = issue.message
      }
    }
    if (!resume) next.resume = 'Please upload your resume'
    if (Object.keys(next).length > 0 || !parsed.success || !resume) {
      setErrors(next)
      requestAnimationFrame(() => {
        const first = formRef.current?.querySelector<HTMLElement>('[data-invalid="true"]')
        first?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
      toast.error('A few fields need your attention.')
      return
    }

    setLoading(true)
    try {
      const payload = {
        ...parsed.data,
        role_slug: slug,
        role_title: job?.title ?? slug,
        resume: {
          filename: resume.name,
          contentType: resume.type || 'application/octet-stream',
          base64: await fileToBase64(resume),
        },
      }
      const res = await fetch(`${API_BASE}/api/v5/careers/applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof json.message === 'string' ? json.message : 'Submission failed')

      try {
        sessionStorage.setItem(
          CANDIDATE_KEY,
          JSON.stringify({ slug, name: parsed.data.full_name, email: parsed.data.email, at: Date.now() }),
        )
      } catch {
        /* storage unavailable: the assessment page asks for the email instead */
      }
      if (hasAssessment) {
        router.push(`/careers/${slug}/apply/assessment`)
      } else {
        setSubmitted(true)
        setLoading(false)
        window.scrollTo({ top: 0, behavior: 'smooth' })
      }
    } catch (error) {
      toast.error(
        error instanceof Error && error.message !== 'Failed to fetch'
          ? error.message
          : 'We could not submit your application. Please try again, or email seltra.commerce@gmail.com.',
      )
      setLoading(false)
    }
  }

  if (!job || job.status === 'closed') {
    return (
      <CareersShell marks={false}>
        <main className="relative z-10 mx-auto max-w-xl px-5 pb-24 pt-40 text-center">
          <h1 className="text-3xl font-semibold tracking-tight">
            This role is <span className="text-[#4ade80]">not open.</span>
          </h1>
          <Link href="/careers#roles" className="btn btn-lg btn-primary mt-8">See open roles</Link>
        </main>
      </CareersShell>
    )
  }

  if (submitted) {
    const firstName = data.full_name.trim().split(/\s+/)[0]
    return (
      <CareersShell marks={false}>
        <main className="relative z-10 mx-auto max-w-xl px-5 pb-24 pt-40 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-[#4ade80]" />
          <h1 className="mt-5 text-balance text-3xl font-semibold tracking-tight">
            {firstName ? `Thanks, ${firstName}.` : 'Thank you.'} <span className="text-[#4ade80]">Application received.</span>
          </h1>
          <p className="mt-4 text-[15px] leading-relaxed text-white/65">
            We read every application ourselves. If there is a fit for {job.title}, we will email you to set up an
            introductory conversation.
          </p>
          <Link href="/careers#roles" className="btn btn-lg btn-glass-dark mt-8">See other roles</Link>
        </main>
      </CareersShell>
    )
  }

  return (
    <CareersShell marks={false}>
      <main className="relative z-10 mx-auto max-w-[1100px] px-5 pb-24 pt-28 sm:px-8 sm:pt-36">
        <Link href={`/careers/${job.slug}`} aria-label="Back to role" className="landing-menu inline-flex items-center gap-1.5 text-[13px] text-white/55 transition-colors hover:text-[#4ade80]">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to role
        </Link>
        <h1 className="mt-5 text-balance text-[2rem] font-semibold leading-[1.1] tracking-[-0.035em] sm:text-[2.6rem]">
          {job.title}
        </h1>

        <nav className="mt-8 flex gap-8 border-b border-white/10 text-[15px]" aria-label="Role sections">
          <Link href={`/careers/${job.slug}`} className="-mb-px border-b-2 border-transparent pb-3 text-white/55 transition-colors hover:text-white">
            Overview
          </Link>
          <span aria-current="page" className="-mb-px border-b-2 border-[#4ade80] pb-3 font-medium text-white">Application</span>
        </nav>

        <div className="mt-10 grid gap-10 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-16">
          <aside className="hidden lg:block">
            <div className="sticky top-28">
              <RoleFacts facts={roleFacts(job)} />
            </div>
          </aside>

          <form ref={formRef} onSubmit={submit} noValidate className="min-w-0 space-y-10">
            <div className="site-dark-card rounded-[1.5rem] p-6 sm:p-8">
              <h2 className="text-lg font-semibold">About this application</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-white/65">
                Written in English, please. We read every application ourselves.{' '}
                {hasAssessment
                  ? 'As soon as you submit you will see your technical assessment - so you can start straight away.'
                  : 'There is no take-home assessment for this role - if there is a fit, we will invite you to interview.'}
              </p>
            </div>

            <Group title="You">
              <Field label="Full name" required error={errors.full_name}>
                <input className={cn(input, errors.full_name ? 'border-red-400/70' : 'border-white/10')} value={data.full_name} onChange={(e) => set('full_name', e.target.value)} autoComplete="name" placeholder="Type here..." />
              </Field>
              <div className="grid gap-6 sm:grid-cols-2">
                <Field label="Email" required error={errors.email}>
                  <input type="email" className={cn(input, errors.email ? 'border-red-400/70' : 'border-white/10')} value={data.email} onChange={(e) => set('email', e.target.value)} autoComplete="email" placeholder="you@example.com" />
                </Field>
                <Field label="Phone (WhatsApp preferred)" required error={errors.phone}>
                  <input inputMode="tel" className={cn(input, errors.phone ? 'border-red-400/70' : 'border-white/10')} value={data.phone} onChange={(e) => set('phone', e.target.value)} autoComplete="tel" placeholder="+233 ..." />
                </Field>
              </div>
              <Field label="Where are you based?" hint="City, country and timezone - we work remotely and want some overlap." required error={errors.location}>
                <input className={cn(input, errors.location ? 'border-red-400/70' : 'border-white/10')} value={data.location} onChange={(e) => set('location', e.target.value)} placeholder="Accra, Ghana (GMT)" />
              </Field>

              <Field label="Resume" required error={errors.resume}>
                {resume ? (
                  <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3">
                    <FileText className="h-5 w-5 shrink-0 text-[#4ade80]" />
                    <span className="min-w-0 flex-1 truncate text-[15px]">{resume.name}</span>
                    <span className="text-[12px] text-white/40">{(resume.size / 1024).toFixed(0)} KB</span>
                    <button type="button" onClick={() => acceptFile(null)} aria-label="Remove resume" className="rounded-md p-1 text-white/50 hover:bg-white/10 hover:text-white">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <label
                    onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    className={cn(
                      'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-9 text-center transition-colors',
                      dragging ? 'border-[#4ade80] bg-[#4ade80]/10' : errors.resume ? 'border-red-400/70' : 'border-white/20 hover:border-white/40',
                    )}
                  >
                    <Upload className="h-5 w-5 text-white/55" />
                    <span className="text-[15px] text-white/85">Upload file <span className="text-white/45">or drag and drop here</span></span>
                    <span className="text-[12px] text-white/40">PDF or DOCX, up to {MAX_FILE_MB} MB</span>
                    <input type="file" accept=".pdf,.doc,.docx,application/pdf" className="sr-only" onChange={(e) => acceptFile(e.target.files?.[0] ?? null)} />
                  </label>
                )}
              </Field>
            </Group>

            <Group title="Your work">
              <Field label="GitHub profile" hint="Where we can see code you wrote." required error={errors.github}>
                <input className={cn(input, errors.github ? 'border-red-400/70' : 'border-white/10')} value={data.github} onChange={(e) => set('github', e.target.value)} inputMode="url" placeholder="https://github.com/you" />
              </Field>
              <Field label="LinkedIn profile URL" error={errors.linkedin}>
                <input className={cn(input, errors.linkedin ? 'border-red-400/70' : 'border-white/10')} value={data.linkedin} onChange={(e) => set('linkedin', e.target.value)} inputMode="url" placeholder="https://linkedin.com/in/you" />
              </Field>
              <Field label="Anything else we should look at?" hint="Personal site, writing, talks, open source, a product you run.">
                <input className={cn(input, 'border-white/10')} value={data.links ?? ''} onChange={(e) => set('links', e.target.value)} placeholder="Links, separated by commas" />
              </Field>
              <Field label="Have you built something with an AI app builder you would like to share?" hint="Seltra, Lovable, v0, Bolt or similar. Share a link, with a password if it is protected." error={errors.built_with_ai}>
                <input className={cn(input, errors.built_with_ai ? 'border-red-400/70' : 'border-white/10')} value={data.built_with_ai ?? ''} onChange={(e) => set('built_with_ai', e.target.value)} inputMode="url" placeholder="https://" />
              </Field>
            </Group>

            <Group title="Your thinking">
              <Field label="Why do you want to join Seltra specifically, and what makes you a great fit?" required error={errors.why_seltra}>
                <textarea className={cn(textarea, errors.why_seltra ? 'border-red-400/70' : 'border-white/10')} value={data.why_seltra} onChange={(e) => set('why_seltra', e.target.value)} placeholder="Type here..." />
              </Field>
              <Field label="What is the most impressive system you have built or operated?" hint="What was the hardest technical decision, and what would you reverse today?" required error={errors.impressive_work}>
                <textarea className={cn(textarea, errors.impressive_work ? 'border-red-400/70' : 'border-white/10')} value={data.impressive_work} onChange={(e) => set('impressive_work', e.target.value)} placeholder="Type here..." />
              </Field>
              <Field label="Tell us about a production incident you debugged." hint="The symptom, how you found the root cause, the fix, and what changed afterwards." required error={errors.production_story}>
                <textarea className={cn(textarea, errors.production_story ? 'border-red-400/70' : 'border-white/10')} value={data.production_story} onChange={(e) => set('production_story', e.target.value)} placeholder="Type here..." />
              </Field>
            </Group>

            <Group title="Working together">
              <Field label="What is the earliest date you can start?" required error={errors.start_date}>
                <input className={cn(input, errors.start_date ? 'border-red-400/70' : 'border-white/10')} value={data.start_date} onChange={(e) => set('start_date', e.target.value)} placeholder="Immediately, or a date" />
              </Field>
              <Field label="How did you hear about us?">
                <select value={data.heard_from ?? ''} onChange={(e) => set('heard_from', e.target.value)} className={cn(input, 'border-white/10 [&>option]:bg-neutral-900')}>
                  <option value="">Select...</option>
                  {HEARD.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              </Field>
            </Group>

            <div className="flex flex-col gap-4 border-t border-white/10 pt-8 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-md text-[13px] leading-relaxed text-white/45">
                By submitting, you agree that Seltra may process your details to evaluate your application. We only use
                them for hiring and never share them.
              </p>
              <button type="submit" disabled={loading} className="btn btn-lg btn-primary shrink-0 disabled:opacity-60">
                {loading ? <><Loader2 className="h-4 w-4 animate-spin" /> Submitting...</> : 'Submit application'}
              </button>
            </div>
          </form>
        </div>
      </main>
    </CareersShell>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-6">
      <h2 className="border-b border-white/10 pb-3 text-[1.15rem] font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  )
}

function Field({ label, hint, required, error, children }: { label: string; hint?: string; required?: boolean; error?: string; children: ReactNode }) {
  return (
    <div data-invalid={error ? 'true' : undefined} className="space-y-2">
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

function Choice({ value, options, onChange, invalid }: { value: string; options: string[]; onChange: (value: string) => void; invalid?: boolean }) {
  return (
    <div role="radiogroup" className="flex flex-wrap gap-2.5">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          onClick={() => onChange(option)}
          className={cn(
            'h-11 min-w-[88px] rounded-xl border px-5 text-[14.5px] transition-colors',
            value === option
              ? 'border-[#4ade80] bg-[#4ade80]/10 text-white'
              : invalid ? 'border-red-400/60 text-white/70' : 'border-white/10 bg-white/[0.03] text-white/70 hover:border-white/30',
          )}
        >
          {option}
        </button>
      ))}
    </div>
  )
}
