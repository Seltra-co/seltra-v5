import { notFound } from 'next/navigation'
import fixture from '../../../fixtures/run-886a3fb3.json'
import freshFixture from '../../../fixtures/f3b49baa-86d8-472f-bd4d-56577cd9fd1c.run-events.json'
import { restoreWorkflowEvents, type WorkflowEvent } from '@/lib/builder/run-events'
import { RunActivityStoryPanel } from './RunActivityStoryPanel'

export default async function RunActivityStoryPage({ searchParams }: { searchParams: Promise<{ fixture?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const fresh = (await searchParams).fixture === 'f3'
  const selectedFixture = fresh ? freshFixture : fixture
  const runId = selectedFixture[0]?.runId ?? 'activity-story'
  const base = restoreWorkflowEvents(runId, selectedFixture)
  const timestamp = Date.parse(base.at(-1)?.ts ?? new Date().toISOString())
  const toolRows: WorkflowEvent[] = Array.from({ length: 55 }, (_, index) => ({
    runId, seq: 51 + index, ts: new Date(timestamp + index * 100).toISOString(), phase: 'building', type: 'status', actor: 'builder', payload: {},
    sourceType: 'tool.finished', sourceAgent: 'builder', sourcePayload: { toolCallId: `story-tool-${index}`, name: index % 2 ? 'search_replace' : 'write_file', target: `src/features/story/long-component-name-${index}.tsx`, input: { path: `src/features/story/long-component-name-${index}.tsx` }, output: { changed: true }, state: 'ok' },
  }))
  const outputRows: WorkflowEvent[] = Array.from({ length: 5000 }, (_, index) => ({
    runId, seq: 106 + index, ts: new Date(timestamp + 6000 + index).toISOString(), phase: 'preparing', type: 'status', actor: 'builder', payload: {},
    sourceType: 'terminal.output', sourceAgent: 'builder', sourcePayload: { terminalId: 'story-preview', stream: index % 100 === 0 ? 'stderr' : 'stdout', chunk: `preview line ${index}: ${'A realistic boot message for a long running development server '.repeat(2)}` },
  }))
  const events = restoreWorkflowEvents(runId, [...selectedFixture, ...toolRows.map((event) => ({ ...event, seq: event.seq, payload: event.sourcePayload })), ...outputRows.map((event) => ({ ...event, seq: event.seq, payload: event.sourcePayload }))])

  const clientSteps = fresh ? [{ id: 'run-record', label: 'Run record ready', at: Date.now() - 4_000, source: 'client' as const }, { id: 'workspace', label: 'Workspace ready', at: Date.now() - 2_000, source: 'client' as const }] : []
  return <RunActivityStoryPanel events={events} clientSteps={clientSteps} />
}
