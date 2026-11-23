'use client'

import type { WorkflowEvent } from '@/lib/builder/run-events'
import { RunActivityPanel } from '@/components/dashboard/RunActivityPanel'

export function RunActivityStoryPanel({ events, clientSteps }: { events: WorkflowEvent[]; clientSteps: Array<{ id: string; label: string; at: number; source: 'client' }> }) {
  return <main className="min-h-screen bg-[#101311] px-4 py-10 text-white sm:px-8">
    <div className="mx-auto max-w-3xl space-y-3">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-300">Development component story</p>
      <h1 className="text-2xl font-semibold">Agent run activity</h1>
      <p className="text-sm text-white/50">Fixture replay plus 55 tool calls and a 5,000 line terminal stress case.</p>
      <RunActivityPanel events={events} clientSteps={clientSteps} active={false} onRetry={() => undefined} onOpenLogs={() => undefined} />
    </div>
  </main>
}
