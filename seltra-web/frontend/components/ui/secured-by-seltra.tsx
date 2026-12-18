import { Lock } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * "Secured by Seltra" with a padlock: placed where someone signs in, enters a code or pays. A small green seal rather
 * than grey fine print, so it reads as a promise: the lock sits in a filled green disc, the words in a calm pill.
 */
export function SecuredBySeltra({ className, tone = 'muted' }: { className?: string; tone?: 'muted' | 'light' }) {
  const light = tone === 'light'
  return (
    <div className={cn('flex justify-center', className)}>
      <p
        className={cn(
          'inline-flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-[12px] font-semibold leading-none tracking-[-0.01em]',
          light ? 'border-white/15 bg-white/10 text-white/85' : 'border-emerald-600/15 bg-emerald-50/80 text-emerald-900',
        )}
      >
        <span
          aria-hidden
          className={cn(
            'grid h-5 w-5 place-items-center rounded-full shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)]',
            light ? 'bg-emerald-400 text-emerald-950' : 'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white',
          )}
        >
          <Lock className="h-3 w-3" strokeWidth={2.75} />
        </span>
        <span>Secured by Seltra</span>
      </p>
    </div>
  )
}
