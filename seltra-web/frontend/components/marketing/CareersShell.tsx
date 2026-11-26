//seltra-web/frontend/components/marketing/CareersShell.tsx
import type { ReactNode } from 'react'
import { BackgroundMark } from '@/components/marketing/BackgroundMark'
import { SiteHeader } from '@/components/marketing/SiteHeader'
import { SiteFooter } from '@/components/marketing/SiteFooter'

/** Shared dark page chrome for role, application and assessment pages. */
export function CareersShell({ children, marks = true }: { children: ReactNode; marks?: boolean }) {
  return (
    <div className="site-dark relative min-h-screen overflow-x-clip">
      <SiteHeader dark />
      {marks && (
        <>
          <BackgroundMark tone="dark" className="left-0 top-28 w-[240px] sm:w-[340px] lg:w-[460px]" />
          <BackgroundMark tone="dark" className="right-0 top-[58%] w-[220px] sm:w-[300px] lg:w-[400px]" />
        </>
      )}
      {children}
      <SiteFooter />
    </div>
  )
}

export function RoleFacts({
  facts,
}: {
  facts: { label: string; value: string }[]
}) {
  return (
    <dl className="divide-y divide-white/10 text-[14px]">
      {facts.map((fact) => (
        <div key={fact.label} className="py-3.5 first:pt-0 last:pb-0">
          <dt className="text-[12px] text-white/45">{fact.label}</dt>
          <dd className="mt-1 leading-snug text-white/85">{fact.value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function roleFacts(job: {
  location: string
  type: string
  department: string
  team: string
  compensation: string
  reportsTo?: string
}) {
  return [
    { label: 'Location', value: job.location },
    { label: 'Employment type', value: job.type },
    { label: 'Department', value: `${job.team} / ${job.department}` },
    { label: 'Compensation', value: job.compensation },
    ...(job.reportsTo ? [{ label: 'Reports to', value: job.reportsTo }] : []),
  ]
}
