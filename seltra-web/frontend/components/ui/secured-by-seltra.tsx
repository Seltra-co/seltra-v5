import { Lock } from 'lucide-react'
import { cn } from '@/lib/utils'

/** "Secured by Seltra" with a padlock: placed where someone signs in, enters a code or pays. */
export function SecuredBySeltra({ className, tone = 'muted' }: { className?: string; tone?: 'muted' | 'light' }) {
  return (
    <p
      className={cn(
        'flex items-center justify-center gap-1.5 text-[12px] font-normal leading-none',
        tone === 'light' ? 'text-white/60' : 'text-neutral-500',
        className,
      )}
    >
      <Lock aria-hidden className="h-3 w-3" fill="currentColor" strokeWidth={2.5} />
      <span>Secured by Seltra</span>
    </p>
  )
}
