import * as React from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

function CodeBlock({ className, variant = 'default', size = 'default', ...props }: React.ComponentProps<'div'> & { variant?: 'default' | 'destructive'; size?: 'default' | 'sm' }) {
  return <div data-slot="code-block" data-variant={variant} data-size={size} className={cn('group/code-block flex min-w-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-black/25 text-sm text-white/80', variant === 'destructive' && 'border-rose-300/25 bg-rose-950/20 text-rose-100', size === 'sm' && 'text-xs', className)} {...props} />
}

function CodeBlockHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="code-block-header" className={cn('flex min-w-0 items-center justify-between gap-2 border-b border-white/10 px-3 py-2 text-xs text-white/55', className)} {...props} />
}

function CodeBlockTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="code-block-title" className={cn('min-w-0 truncate font-medium', className)} {...props} />
}

function CodeBlockActions({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="code-block-actions" className={cn('flex shrink-0 items-center gap-1', className)} {...props} />
}

function CodeBlockCopyButton({ code, className, ...props }: Omit<React.ComponentProps<typeof Button>, 'onClick'> & { code: string }) {
  const [copied, setCopied] = React.useState(false)
  return <Button type="button" variant="ghost" size="icon" aria-label={copied ? 'Copied terminal output' : 'Copy terminal output'} className={cn('h-7 w-7 text-white/55 hover:text-white', className)} onClick={() => { void navigator.clipboard.writeText(code).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1200) }) }} {...props}>{copied ? <Check /> : <Copy />}</Button>
}

function CodeBlockContent({ className, children, wrap = false, lineNumbers = false, startLine = 1, style, ...props }: React.ComponentProps<'pre'> & { wrap?: boolean; lineNumbers?: boolean; startLine?: number }) {
  return <pre data-slot="code-block-content" data-wrap={wrap || undefined} data-numbered={lineNumbers || undefined} dir="ltr" tabIndex={0} style={{ counterReset: `line ${startLine - 1}`, ...style }} className={cn('min-h-0 min-w-0 overflow-auto px-3 py-3 text-start font-mono leading-relaxed outline-none', wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre', lineNumbers && '[counter-increment:line]', className)} {...props}><code data-slot="code-block-code">{children}</code></pre>
}

function CodeBlockFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="code-block-footer" className={cn('flex min-w-0 items-center gap-2 px-3 pb-3 text-xs text-white/45', className)} {...props} />
}

export { CodeBlock, CodeBlockHeader, CodeBlockTitle, CodeBlockActions, CodeBlockCopyButton, CodeBlockContent, CodeBlockFooter }
