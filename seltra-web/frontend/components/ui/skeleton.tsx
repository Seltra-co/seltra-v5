import { cn } from '@/lib/utils'

/** A shimmering placeholder block for content that is still loading. Size and shape come from className. */
export function Skel({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('skel block rounded-md', className)} />
}

/** Wraps skeleton markup so screen readers announce one "loading" state instead of the shapes. */
export function SkelGroup({ label = 'Loading', className, children }: { label?: string; className?: string; children: React.ReactNode }) {
  return <div role="status" aria-busy="true" aria-live="polite" className={className}><span className="sr-only">{label}</span>{children}</div>
}
