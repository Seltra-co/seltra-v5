'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

/** What a verification attempt returns. `ok: false` shows the message and clears the boxes so the user can retry. */
export type OtpResult = { ok: boolean; message?: string }
type Status = 'idle' | 'verifying' | 'success' | 'error'

const ERROR_RESET_MS = 900

const TONES = {
  light: {
    box: 'border-neutral-300 bg-white text-neutral-900 focus:border-[#16a34a] focus:ring-4 focus:ring-[#16a34a]/15',
    verifying: 'border-[#16a34a] bg-white text-neutral-900',
    success: 'border-[#16a34a] bg-[#f0fdf4] text-[#15803d]',
    error: 'border-red-500 bg-red-50 text-red-700',
    hint: 'text-neutral-500',
    ok: 'text-[#15803d]',
    bad: 'text-red-600',
  },
  dark: {
    box: 'border-white/15 bg-[#101111] text-white focus:border-[#22c55e] focus:ring-4 focus:ring-[#22c55e]/20',
    verifying: 'border-[#22c55e] bg-[#101111] text-white',
    success: 'border-[#22c55e] bg-[#22c55e]/10 text-[#86efac]',
    error: 'border-red-400 bg-red-500/10 text-red-200',
    hint: 'text-white/55',
    ok: 'text-[#86efac]',
    bad: 'text-red-300',
  },
} as const

/**
 * Segmented one-time-code input. The moment every box is filled it calls `onComplete`, shows a verifying state, then
 * either a success state or a shake with the error message (and clears itself) with no button to press.
 * Handles typing, paste, backspace, arrow keys and OS / SMS autofill (`autocomplete="one-time-code"`).
 * A code filled in programmatically (for example a local dev code) is verified automatically too.
 */
export function OtpInput({
  value, onChange, onComplete, length = 6, tone = 'light', autoFocus = true, disabled = false, label = 'Verification code', className,
}: {
  value: string
  onChange: (next: string) => void
  onComplete?: (code: string) => Promise<OtpResult> | OtpResult
  length?: number
  tone?: keyof typeof TONES
  autoFocus?: boolean
  disabled?: boolean
  label?: string
  className?: string
}) {
  const t = TONES[tone]
  const refs = useRef<Array<HTMLInputElement | null>>([])
  const [status, setStatus] = useState<Status>('idle')
  const [message, setMessage] = useState('')
  const lastSubmitted = useRef('')
  const completeRef = useRef(onComplete)
  completeRef.current = onComplete
  const changeRef = useRef(onChange)
  changeRef.current = onChange
  const statusRef = useRef<Status>('idle')
  statusRef.current = status
  const timer = useRef<number | undefined>(undefined)

  const digits = value.replace(/\D/g, '').slice(0, length)
  const focusBox = useCallback((index: number) => {
    const el = refs.current[Math.max(0, Math.min(length - 1, index))]
    el?.focus(); el?.select()
  }, [length])

  useEffect(() => { if (autoFocus) focusBox(digits.length >= length ? length - 1 : digits.length) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => window.clearTimeout(timer.current), [])

  // Where the browser supports it (Chrome on Android), read a code from an incoming SMS and fill it in with no tap.
  useEffect(() => {
    if (disabled || typeof window === 'undefined' || !('OTPCredential' in window) || !navigator.credentials) return
    const controller = new AbortController()
    const request = { otp: { transport: ['sms'] }, signal: controller.signal } as unknown as CredentialRequestOptions
    navigator.credentials.get(request).then((credential) => {
      const code = (credential as { code?: string } | null)?.code?.replace(/\D/g, '').slice(0, length)
      if (code && code.length === length) changeRef.current(code)
    }).catch(() => undefined)
    return () => controller.abort()
  }, [disabled, length])

  // Verify automatically as soon as the last digit lands.
  useEffect(() => {
    if (digits.length < length) {
      if (status === 'error') { setStatus('idle'); setMessage('') }
      return
    }
    if (!completeRef.current || lastSubmitted.current === digits || statusRef.current === 'verifying' || statusRef.current === 'success') return
    lastSubmitted.current = digits
    setStatus('verifying'); setMessage('')
    const fail = (text?: string) => {
      setStatus('error'); setMessage(text || 'That code did not work. Try again.')
      timer.current = window.setTimeout(() => {
        lastSubmitted.current = ''
        changeRef.current('')
        setStatus('idle')
        focusBox(0)
      }, ERROR_RESET_MS)
    }
    Promise.resolve(completeRef.current(digits)).then((result) => {
      if (result && result.ok === false) fail(result.message)
      else setStatus('success')
    }).catch((error) => fail(error instanceof Error ? error.message : undefined))
  }, [digits]) // eslint-disable-line react-hooks/exhaustive-deps

  const setAt = (index: number, incoming: string) => {
    const clean = incoming.replace(/\D/g, '')
    if (!clean) return
    // A whole code dropped into any box (keyboard suggestion, autofill, paste) always fills from the first box.
    if (clean.length >= length) { changeRef.current(clean.slice(0, length)); focusBox(length - 1); return }
    const chars = digits.split('')
    for (let i = 0; i < clean.length && index + i < length; i++) chars[index + i] = clean[i]
    const next = chars.join('').slice(0, length)
    changeRef.current(next)
    focusBox(Math.min(index + clean.length, length - 1))
  }

  const locked = status === 'verifying' || status === 'success'
  const boxState = status === 'error' ? t.error : status === 'success' ? t.success : status === 'verifying' ? t.verifying : t.box

  return (
    <div className={className}>
      <div role="group" aria-label={label} className={cn('flex items-center justify-between gap-2 sm:gap-3', status === 'error' && 'otp-shake')}>
        {Array.from({ length }, (_, index) => (
          <input
            key={index}
            ref={(el) => { refs.current[index] = el }}
            value={digits[index] ?? ''}
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="one-time-code"
            name="one-time-code"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            maxLength={length}
            aria-label={`${label}, digit ${index + 1} of ${length}`}
            aria-invalid={status === 'error'}
            disabled={disabled}
            readOnly={locked}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setAt(index, event.target.value)}
            onPaste={(event) => { event.preventDefault(); setAt(index, event.clipboardData.getData('text')) }}
            onKeyDown={(event) => {
              if (event.key === 'Backspace') {
                event.preventDefault()
                const chars = digits.split('')
                if (chars[index]) { chars[index] = ''; changeRef.current(chars.join('').replace(/\s/g, '')) } else if (index > 0) { chars[index - 1] = ''; changeRef.current(chars.join('')); focusBox(index - 1) }
              } else if (event.key === 'ArrowLeft') { event.preventDefault(); focusBox(index - 1) }
              else if (event.key === 'ArrowRight') { event.preventDefault(); focusBox(index + 1) }
            }}
            className={cn(
              'h-12 min-w-0 flex-1 rounded-xl border text-center text-xl font-semibold tabular-nums outline-none transition-[border-color,background-color,box-shadow,transform] duration-200 sm:h-14 sm:text-2xl',
              boxState,
              digits[index] && status === 'idle' && 'scale-[1.03]',
              locked && 'cursor-default',
              'disabled:opacity-60',
            )}
          />
        ))}
      </div>
      <p role="status" aria-live="polite" className={cn('mt-2 flex min-h-[18px] items-center gap-1.5 text-xs', status === 'error' ? t.bad : status === 'success' ? t.ok : t.hint)}>
        {status === 'verifying' && <><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Checking your code…</>}
        {status === 'success' && <><Check className="h-3.5 w-3.5" />Code verified</>}
        {status === 'error' && message}
      </p>
    </div>
  )
}
