import { cn } from '@/lib/utils'

/**
 * "Secured by Seltra" with a padlock: placed where someone signs in, enters a code or pays. Drawn like a checkout
 * padlock: a small solid body with a thin shackle, a little shorter than the text, in the same grey.
 */
export function SecuredBySeltra({ className, tone = 'muted' }: { className?: string; tone?: 'muted' | 'light' }) {
  return (
    <p
      className={cn(
        'flex items-center justify-center gap-[7px] text-[12.5px] font-normal leading-none tracking-[0.01em]',
        tone === 'light' ? 'text-white/60' : 'text-neutral-500',
        className,
      )}
    >
      <svg aria-hidden viewBox="0 0 10 12" className="h-[11px] w-[9px] shrink-0 -translate-y-px">
        <path d="M2.6 5.2V3.6a2.4 2.4 0 0 1 4.8 0v1.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <rect x="0.8" y="5" width="8.4" height="6.4" rx="1.5" fill="currentColor" />
      </svg>
      <span>Secured by Seltra</span>
    </p>
  )
}
