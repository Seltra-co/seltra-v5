// In-process service metrics, written to the log as one JSON line a minute (event "runtime_metrics").
// Render keeps the log stream, so this gives throughput, latency, errors, saturation and memory per instance
// with no extra service. Ship the same lines to a log platform later without changing this code.
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { hostname } from 'node:os'

const INTERVAL_MS = 60_000
const MAX_SAMPLES = 5_000

const loopDelay = monitorEventLoopDelay({ resolution: 20 })
let window = { requests: 0, errors5xx: 0, errors4xx: 0, slow: 0, aborted: 0, latencies: [] as number[] }
let inFlight = 0
let timer: NodeJS.Timeout | undefined

export function requestStarted() {
  inFlight += 1
}

export function requestFinished(status: number, latencyMs: number, slow: boolean) {
  inFlight = Math.max(0, inFlight - 1)
  window.requests += 1
  if (status >= 500) window.errors5xx += 1
  else if (status >= 400) window.errors4xx += 1
  if (slow) window.slow += 1
  if (window.latencies.length < MAX_SAMPLES) window.latencies.push(latencyMs)
}

// The client went away before the response finished. Not an error and not a latency sample.
export function requestAborted() {
  inFlight = Math.max(0, inFlight - 1)
  window.aborted += 1
}

function percentile(sorted: number[], q: number) {
  if (!sorted.length) return 0
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))])
}

export function snapshotMetrics() {
  const sorted = [...window.latencies].sort((a, b) => a - b)
  const memory = process.memoryUsage()
  return {
    instance: process.env.RENDER_INSTANCE_ID || hostname(),
    requests: window.requests,
    rps: Number((window.requests / (INTERVAL_MS / 1000)).toFixed(2)),
    errors5xx: window.errors5xx,
    errors4xx: window.errors4xx,
    slowRequests: window.slow,
    aborted: window.aborted,
    latencyP50Ms: percentile(sorted, 0.5),
    latencyP95Ms: percentile(sorted, 0.95),
    latencyP99Ms: percentile(sorted, 0.99),
    inFlight,
    eventLoopDelayP99Ms: Math.round(loopDelay.percentile(99) / 1e6),
    heapUsedMb: Math.round(memory.heapUsed / 1048576),
    rssMb: Math.round(memory.rss / 1048576),
    uptimeSec: Math.round(process.uptime()),
  }
}

export function startRuntimeMetrics() {
  if (timer || process.env.NODE_ENV === 'test') return
  loopDelay.enable()
  timer = setInterval(() => {
    console.info(JSON.stringify({ level: 'info', event: 'runtime_metrics', timestamp: new Date().toISOString(), ...snapshotMetrics() }))
    window = { requests: 0, errors5xx: 0, errors4xx: 0, slow: 0, aborted: 0, latencies: [] }
    loopDelay.reset()
  }, INTERVAL_MS)
  timer.unref()
}
