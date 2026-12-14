// Gateway observability: one JSON line per request, a per-minute runtime summary and process crash logs.
// Render keeps the log stream; the same lines can be shipped to a log platform later unchanged.
import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { hostname } from "node:os";
import { monitorEventLoopDelay } from "node:perf_hooks";

const SLOW_REQUEST_MS = Number(process.env.SLOW_REQUEST_MS) || 2_000;
const METRICS_INTERVAL_MS = 60_000;
const MAX_SAMPLES = 5_000;
const QUIET_PATHS = new Set(["/healthz", "/readyz", "/health"]);
const REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

const loopDelay = monitorEventLoopDelay({ resolution: 20 });
let window = { requests: 0, errors5xx: 0, errors4xx: 0, slow: 0, latencies: [] as number[] };
let inFlight = 0;
let started = false;

function percentile(sorted: number[], q: number) {
  if (!sorted.length) return 0;
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]);
}

/** Tags the request with an id (kept from the caller when well formed) and logs it when the response ends. */
export function observeRequest(request: IncomingMessage, response: ServerResponse) {
  const startedAt = performance.now();
  const incoming = request.headers["x-request-id"];
  const requestId = typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : randomUUID();
  if (!response.headersSent) response.setHeader("x-request-id", requestId);
  inFlight += 1;
  let done = false;
  const finish = (aborted: boolean) => {
    if (done) return;
    done = true;
    inFlight = Math.max(0, inFlight - 1);
    const latencyMs = Math.round(performance.now() - startedAt);
    const status = aborted && !response.headersSent ? 499 : response.statusCode;
    // Never the query string: preview and session tokens can travel there.
    const pathOnly = (request.url ?? "/").split("?")[0].slice(0, 200);
    const streaming = String(response.getHeader("content-type") ?? "").includes("text/event-stream");
    const slow = !streaming && latencyMs >= SLOW_REQUEST_MS;
    window.requests += 1;
    if (status >= 500) window.errors5xx += 1;
    else if (status >= 400) window.errors4xx += 1;
    if (slow) window.slow += 1;
    if (window.latencies.length < MAX_SAMPLES) window.latencies.push(latencyMs);
    if (QUIET_PATHS.has(pathOnly) && status < 400) return;
    const line = JSON.stringify({
      level: status >= 500 ? "error" : status >= 400 || slow ? "warn" : "info",
      event: "http_request_completed",
      timestamp: new Date().toISOString(),
      requestId,
      method: request.method,
      host: request.headers.host,
      path: pathOnly,
      status,
      latencyMs,
      slow,
      aborted,
    });
    if (status >= 500) console.error(line);
    else console.info(line);
  };
  response.once("finish", () => finish(false));
  response.once("close", () => finish(!response.writableFinished));
  return requestId;
}

export function snapshotGatewayMetrics() {
  const sorted = [...window.latencies].sort((a, b) => a - b);
  const memory = process.memoryUsage();
  return {
    instance: process.env.RENDER_INSTANCE_ID || hostname(),
    requests: window.requests,
    rps: Number((window.requests / (METRICS_INTERVAL_MS / 1000)).toFixed(2)),
    errors5xx: window.errors5xx,
    errors4xx: window.errors4xx,
    slowRequests: window.slow,
    latencyP50Ms: percentile(sorted, 0.5),
    latencyP95Ms: percentile(sorted, 0.95),
    latencyP99Ms: percentile(sorted, 0.99),
    inFlight,
    eventLoopDelayP99Ms: Math.round(loopDelay.percentile(99) / 1e6),
    heapUsedMb: Math.round(memory.heapUsed / 1048576),
    rssMb: Math.round(memory.rss / 1048576),
    uptimeSec: Math.round(process.uptime()),
  };
}

/** Starts the metrics timer, crash logging and load-balancer-safe keep-alive on the gateway's server. */
export function startGatewayObservability(server: Server, extra?: () => Record<string, unknown>) {
  if (started) return;
  started = true;
  // Render's load balancer reuses idle connections for up to 60s: outlive it so it never sends on a closed socket.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  loopDelay.enable();
  const timer = setInterval(() => {
    let extras: Record<string, unknown> = {};
    try {
      extras = extra?.() ?? {};
    } catch {
      extras = {};
    }
    console.info(
      JSON.stringify({
        level: "info",
        event: "runtime_metrics",
        service: "core-gateway",
        timestamp: new Date().toISOString(),
        ...snapshotGatewayMetrics(),
        ...extras,
      }),
    );
    window = { requests: 0, errors5xx: 0, errors4xx: 0, slow: 0, latencies: [] };
    loopDelay.reset();
  }, METRICS_INTERVAL_MS);
  timer.unref();
  process.on("unhandledRejection", (reason) => {
    console.error(
      JSON.stringify({
        level: "error",
        event: "unhandled_rejection",
        timestamp: new Date().toISOString(),
        message: reason instanceof Error ? reason.message : String(reason).slice(0, 500),
        stack: reason instanceof Error ? reason.stack?.split("\n").slice(0, 8).join("\n") : undefined,
      }),
    );
  });
  process.on("uncaughtExceptionMonitor", (error) => {
    console.error(
      JSON.stringify({
        level: "fatal",
        event: "uncaught_exception",
        timestamp: new Date().toISOString(),
        message: error.message,
        stack: error.stack?.split("\n").slice(0, 8).join("\n"),
      }),
    );
  });
}
