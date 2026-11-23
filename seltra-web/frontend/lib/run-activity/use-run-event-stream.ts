'use client'

import { useEffect, useRef, useState } from 'react'
import { applyWorkflowEvent, isWorkflowEvent, restoreWorkflowEvents, type WorkflowEvent } from '@/lib/builder/run-events'
import { createRunEventStream, type StreamConnection } from './run-event-stream.mjs'

type SnapshotEvent = { seq: number; ts: string; type: string; phase?: string | null; agent?: string | null; eventKey?: string | null; payload?: unknown }
type OptimisticEvent = { runId: string; type: string; phase?: string; agent?: string; eventKey: string; payload: Record<string, unknown> }
export function useRunEventStream({
  runId,
  sending,
  fetchSnapshot,
  connect,
  onEvent,
}: {
  runId: string
  sending: boolean
  fetchSnapshot: (runId: string) => Promise<SnapshotEvent[]>
  connect: (runId: string, lastSeq: number, signal: AbortSignal) => Promise<Response>
  onEvent?: (event: WorkflowEvent) => void
}) {
  const [events, setEvents] = useState<WorkflowEvent[]>([])
  const [connection, setConnection] = useState<StreamConnection>('closed')
  const streamRef = useRef<ReturnType<typeof createRunEventStream> | null>(null)
  const fetchSnapshotRef = useRef(fetchSnapshot)
  const connectRef = useRef(connect)
  const onEventRef = useRef(onEvent)
  const currentEventsRef = useRef<WorkflowEvent[]>([])
  fetchSnapshotRef.current = fetchSnapshot
  connectRef.current = connect
  onEventRef.current = onEvent

  useEffect(() => {
    if (!runId) {
      setEvents([])
      currentEventsRef.current = []
      setConnection('closed')
      streamRef.current = null
      return
    }
    currentEventsRef.current = []
    const mergeSnapshot = (snapshot: SnapshotEvent[]) => {
      const restored = restoreWorkflowEvents(runId, snapshot)
      currentEventsRef.current = restored.reduce((current, event) => applyWorkflowEvent(current, event), currentEventsRef.current)
      setEvents(currentEventsRef.current)
    }
    const mergeEvent = (value: unknown) => {
      if (!isWorkflowEvent(value) || value.runId !== runId) return
      currentEventsRef.current = applyWorkflowEvent(currentEventsRef.current, value)
      setEvents(currentEventsRef.current)
      onEventRef.current?.(value)
    }
    const stream = createRunEventStream({
      runId,
      fetchSnapshot: (id) => fetchSnapshotRef.current(id),
      connect: (id, seq, signal) => connectRef.current(id, seq, signal),
      onSnapshot: (snapshot) => mergeSnapshot(snapshot as SnapshotEvent[]),
      onEvent: mergeEvent,
      onConnection: setConnection,
    })
    streamRef.current = stream
    return () => {
      stream.stop()
      if (streamRef.current === stream) streamRef.current = null
    }
  }, [runId])

  // `sending` never owns the stream lifecycle. A short snapshot reconcile on
  // completion picks up a last event that raced the UI state transition.
  useEffect(() => {
    if (sending || !runId) return
    const timer = window.setTimeout(() => { void streamRef.current?.reconcile().catch(() => undefined) }, 1000)
    return () => window.clearTimeout(timer)
  }, [sending, runId])

  const addOptimistic = (event: OptimisticEvent) => {
    if (!event.runId || event.runId !== runId) return
    const phase = event.phase === 'understand' || event.phase === 'analyze' ? 'planning'
      : event.phase === 'verify' || event.phase === 'verifying' ? 'verifying'
        : event.phase === 'preparing' ? 'preparing'
          : event.phase === 'ready' || event.phase === 'completed' ? 'ready'
            : event.phase === 'failed' ? 'failed' : 'building'
    const optimistic: WorkflowEvent = {
      runId: event.runId,
      seq: 0,
      ts: typeof event.payload.emittedAt === 'string' ? event.payload.emittedAt : new Date().toISOString(),
      phase,
      type: 'status',
      actor: event.agent === 'planner' ? 'planner' : event.agent === 'builder' ? 'builder' : 'supervisor',
      payload: {},
      eventKey: event.eventKey,
      sourceType: event.type,
      sourcePhase: event.phase ?? null,
      sourceAgent: event.agent ?? null,
      sourcePayload: event.payload,
      pending: true,
    }
    currentEventsRef.current = applyWorkflowEvent(currentEventsRef.current, optimistic)
    setEvents(currentEventsRef.current)
  }

  const lastSeq = events.at(-1)?.seq ?? 0
  const status = events.length ? events.at(-1)?.sourceType ?? events.at(-1)?.type ?? 'running' : 'preparing'
  return { events, status, connection, lastSeq, addOptimistic }
}
