const TERMINAL = new Set(['run.completed', 'run.failed', 'run.stopped', 'run.cancelled'])

function validEvent(value, runId) {
  return value && typeof value === 'object' && value.runId === runId && Number.isSafeInteger(value.seq) && value.seq > 0 && typeof value.ts === 'string' && typeof value.type === 'string'
}

function lastSequence(events) {
  return Array.isArray(events) ? events.reduce((last, event) => Math.max(last, Number(event?.seq) || 0), 0) : 0
}

export function createRunEventStream({ runId, fetchSnapshot, connect, onSnapshot, onEvent, onConnection, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), random = Math.random, now = Date.now, reconcileMinGapMs = 10_000 }) {
  let stopped = false
  let lastSeq = 0
  let terminalSeen = false
  let retryDelay = 500
  let activeController
  let lastReconcileAt = -Infinity
  let trailingReconcile

  const reconcile = async () => {
    lastReconcileAt = now()
    const events = await fetchSnapshot(runId)
    if (stopped || !Array.isArray(events)) return
    lastSeq = Math.max(lastSeq, lastSequence(events))
    onSnapshot(events)
  }

  const consume = async () => {
    try { await reconcile() } catch { lastSeq = 0 }
    while (!stopped) {
      activeController = new AbortController()
      try {
        const response = await connect(runId, lastSeq, activeController.signal)
        if (!response?.ok || !response.body) throw new Error('Run stream unavailable')
        onConnection('live')
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let serverCompleted = false
        while (!stopped) {
          const { value, done } = await reader.read()
          if (done) { serverCompleted = true; break }
          buffer += decoder.decode(value, { stream: true })
          const blocks = buffer.split(/\r?\n\r?\n/)
          buffer = blocks.pop() ?? ''
          for (const block of blocks) {
            if (block.split(/\r?\n/).some((line) => line.startsWith('event:') && line.slice(6).trim() === 'heartbeat')) continue
            const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n')
            if (!data) continue
            let event
            try { event = JSON.parse(data) } catch { continue }
            if (!validEvent(event, runId) || event.seq <= lastSeq) continue
            if (lastSeq && event.seq > lastSeq + 1) {
              // A gap means an event was committed out of order. Fetching the whole snapshot for every gap
              // hammered the database on a busy run, so gaps are reconciled at most once per window, with one
              // trailing check so a missed event is still picked up.
              if (now() - lastReconcileAt >= reconcileMinGapMs) {
                try { await reconcile() } catch { /* Replay the received event and resume from its sequence. */ }
                if (event.seq <= lastSeq) continue
              } else if (!trailingReconcile) {
                trailingReconcile = setTimeout(() => { trailingReconcile = undefined; if (!stopped) void reconcile().catch(() => undefined) }, reconcileMinGapMs)
              }
            }
            lastSeq = event.seq
            onEvent(event)
            if (TERMINAL.has(event.sourceType ?? event.type)) { terminalSeen = true; retryDelay = Math.min(retryDelay, 500) }
          }
        }
        activeController.abort()
        if (serverCompleted) {
          try { await reconcile() } catch { /* Keep the last streamed state. */ }
          if (!stopped) onConnection('closed')
          stopped = true
          break
        }
      } catch {
        activeController?.abort()
      }
      if (!stopped) {
        onConnection('reconnecting')
        await sleep(Math.round(retryDelay * (0.75 + random() * 0.5)))
        retryDelay = Math.min(retryDelay * 2, 8000)
      }
    }
  }

  const ready = consume()
  return {
    ready,
    stop() { stopped = true; clearTimeout(trailingReconcile); activeController?.abort(); onConnection('closed') },
    reconcile,
    get lastSeq() { return lastSeq },
    get terminalSeen() { return terminalSeen },
  }
}
