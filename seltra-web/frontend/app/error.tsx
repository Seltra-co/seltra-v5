'use client'

import Link from 'next/link'
import { RotateCcw } from 'lucide-react'

/** Shown when a page fails. It never displays the error itself; the reference lets support find it in our logs. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#f7fbf8] px-5 text-center">
      <img src="/assets/brand/logo.png" alt="seltra" width={1660} height={475} className="h-6 w-auto" />
      <h1 className="mt-10 text-[2rem] font-semibold tracking-[-0.035em] text-neutral-950">
        Something went wrong<span className="text-[#16a34a]">.</span>
      </h1>
      <p className="mt-3 max-w-md text-[15px] leading-relaxed text-neutral-600">
        This page could not load. Your data is safe. Try again, or come back in a moment.
      </p>
      {error.digest && <p className="mt-3 font-mono text-[12px] text-neutral-400">Reference {error.digest.slice(0, 32)}</p>}
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <button type="button" onClick={reset} className="btn btn-primary">
          <RotateCcw className="h-4 w-4" /> Try again
        </button>
        <Link href="/" className="btn btn-secondary">Back to Seltra</Link>
      </div>
    </div>
  )
}
