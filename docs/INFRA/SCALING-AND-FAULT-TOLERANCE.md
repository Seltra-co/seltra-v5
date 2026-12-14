# Scaling, load balancing and fault tolerance

Updated 2026-12-14. MVP target: **1,000 active users** with no errors and acceptable latency.

## 1. Request paths

```
Shopper ──► Cloudflare (WAF, rate limit, cache) ──► Store Worker ──► R2 / static site
Merchant ─► Vercel (commerce.seltra.co, Next 16) ──► /api/v5 route handler ──► Render backend ──► Neon (pooled)
Builder ──► Render Core gateway (WebSocket + HTTP) ──► Cloudflare Sandbox per workspace
                                                     └► model providers (balanced, queued)
```

- **Load balancing.** Cloudflare's edge serves stores, Vercel's edge serves the merchant app, and Render's load balancer sits in front of each Render service. Render spreads requests across all instances of a service and sends traffic only to instances that pass the health check. No extra load balancer is needed; we scale by adding instances.
- **Stores keep working when the backend is down.** Published sites are static files on R2 behind the Worker, so shoppers can browse even if Render or Neon is down. Only checkout and live product reads need the API.

## 2. Load test results (2026-12-14)

The tests ran from one machine in Accra after Neon was set to always on (0.5–4 CU), with the backend on a single 0.5 CPU / 512 MB instance. Script: one `fetch` loop per concurrent client.

| Target | Requests / concurrency | Result | Throughput | Latency p50 / p95 / p99 |
|---|---|---|---|---|
| Backend `/api/v5/health` (no DB) | 1000 / 100 | 0 errors | 223 rps | 323 / 1158 / 1222 ms |
| Backend `/api/v5/health/ready` (DB `SELECT 1`) | 1000 / 50 | 0 errors | 124 rps | 359 / 771 / 877 ms |
| Backend `/api/v5/health/ready` | 1000 / 100 | 0 errors | 211 rps | 364 / 1006 / 1129 ms |
| Backend `/api/v5/health/ready` | 1500 / 200 | **6.9% connect timeouts** | 135 rps | 377 / 10547 / 10689 ms |
| Through Vercel: `commerce.seltra.co/api/v5/health/ready` | 1000 / 100 | 0 errors | 176 rps | 375 / 1464 / 1611 ms |
| Store `sika-botanics.seltra.co/` (Cloudflare) | 1000 / 100 | 0 errors | 104 rps | 69 / 1567 / 7693 ms |
| Backend storefront products (unknown slug, DB lookup) | 500 / 50 | 0 errors | 77 rps | 449 / 1230 / 1423 ms |

How to read it:
- 1,000 active users is roughly 20–60 requests per second at peak: a page view every 15–50 s per user, plus a burst while the builder runs. Through the real path the single small backend instance served about **175–210 requests per second with no errors** at 100 concurrent requests. That is 3–10× headroom over the target.
- The failures at 200 concurrent were TCP connect timeouts (`UND_ERR_CONNECT_TIMEOUT`), not 5xx responses. That is one client opening 200 sockets to one small instance. Real users arrive from many IPs, but this is also where a 0.5 CPU instance runs out. **Add instances before p95 goes over 1 s in `runtime_metrics`.**
- Most of the latency floor is the round trip from Ghana to Render and Neon (about 300 ms). Region placement matters more than code here.
- The first run of the day, before scale-to-zero was turned off, stalled for about 40 s while Neon woke up. Neon is now always on, so this no longer happens.
- Not load-tested: AI builds. Each build uses a sandbox and paid model calls, so builds are capped by `RunBudgets` and the model queue, not by HTTP capacity. Watch `modelQueue` in Core's `runtime_metrics`.

Re-run: `node load.mjs <url> <requests> <concurrency>` (in the session scratchpad; it is ten lines and easy to recreate). Test against `/api/v5/health/ready`, not raw database credentials.

## 3. Render setup for launch (set in the Render dashboard; Pro workspace)

| Service | Now | Set for launch | Why |
|---|---|---|---|
| `seltra-v5-merchant-backend` | 1 × 0.5 CPU / 512 MB | **Standard (1 CPU / 2 GB) × 2 instances**; health check path `/api/v5/health/ready` | Two instances survive one instance crashing or deploying; the health check takes a bad instance out of rotation; more CPU raises the connect-timeout ceiling |
| `seltra-v5-merchant-ai-core` | 1 × 0.5 CPU / 512 MB | **Standard or Pro (2 CPU / 4 GB) × 1**; health check `/healthz` | Core holds WebSocket sessions and in-memory run state (session resume buffers, model queue), so scale it **up**, not out, until sessions are sticky or shared |

Notes for more than one backend instance:
- The Neon pool is 15 connections per instance (`connection-url.ts`). With 2–3 instances that is 30–45 connections, well under the Neon pooler's limit.
- Some per-IP rate limiters are in memory, so they become per instance. Effective limits are N× looser. This is acceptable at 2 instances; move them to Redis or Upstash if you go to 4+.
- Background loops run on every instance:
  - scheduled emails use a conditional claim (`updateMany` on `status: 'pending'`), so they are safe;
  - payment reconcile and the order-reminder agent use status-conditioned updates.

  Before going to 3+ instances, review each loop in `payment.service.ts`, `order-agent.service.ts`, `guardian.service.ts` and `workspace-cleanup.service.ts` for double work, or run them on one instance with `JOBS_LEADER=true`. Not built yet: P1 in this doc.
- Deploys roll out instance by instance with health checks, so there is no downtime.

Autoscaling (Render Pro): set the backend to 2–4 instances at 70% CPU target once you have seen a day of `runtime_metrics`.

## 4. Fault tolerance in the code

| Failure | What happens |
|---|---|
| An instance dies or deploys | Render's load balancer routes around it (needs 2+ instances and the health check). Nest shutdown hooks finish in-flight requests on SIGTERM. |
| Load balancer reuses an idle socket | `keepAliveTimeout` is 65 s and `headersTimeout` is 66 s on backend and Core, above Render's 60 s idle timeout. This prevents random 502s under load. |
| Neon slow or briefly unreachable | `connect_timeout` is 15 s and `pool_timeout` is 30 s. Transient query failures are retried (`db/retry-query.ts`). `/health/ready` returns 503, so the instance is taken out of rotation instead of serving errors. |
| Paystack unreachable during checkout | The order is not saved and the shopper sees a failure. Paystack's webhook and reconcile confirm it later, so no money is lost and nothing is double-counted. |
| Model provider down or rate-limited | Core's `ModelBalancer` fails over across the pool. `ModelQueue` queues with timeouts and retries with backoff (`model_queue_retry` logs). |
| Builder WebSocket drops | The session is kept for the grace period, a running build continues, and frames are replayed on resume (`session_resumed`). |
| Unhandled promise rejection or exception | Logged as JSON (`unhandled_rejection`, `uncaught_exception`); Render restarts the process if it exits. |
| Cloudflare or Worker issue | Stores serve from R2 through the Worker. Unknown hosts return a branded 404, not a wrong store. |

## 5. Observability (shipped 2026-12-14)

Both services write one JSON line per request (`http_request_completed`) and one per minute per instance (`runtime_metrics`). See [../security/SECURITY-STATUS.md §3](../security/SECURITY-STATUS.md) for the fields. Health probes are not logged unless they fail. Query strings are never logged. `SLOW_REQUEST_MS` (backend default 1500 ms, Core 2000 ms) sets the `slow` flag.

Launch-day watch list (Render → Logs, search the event name):
- `runtime_metrics`: `errors5xx` > 0 for several minutes, `latencyP95Ms` > 1500, `eventLoopDelayP99Ms` > 200, `rssMb` near the instance's memory.
- `http_request_completed` with `"level":"error"`.
- `order_verify_mismatch`, `unhandled_rejection`.

### Next steps to scale observability
1. Ship Render logs to a log platform (Render log streams → Better Stack, Axiom or Datadog). Build dashboards from `runtime_metrics` and alerts on 5xx rate, p95 and verify mismatches.
2. Uptime checks on `/api/v5/health/ready`, `preview.seltra.co/healthz` and one store.
3. OpenTelemetry tracing (backend → Neon, Core → sandbox and models), reusing `X-Request-ID` as the correlation id.
4. Sentry (or similar) for frontend and backend exceptions with release tags.

## 6. Capacity plan beyond MVP

| Users | Backend | Core | Database |
|---|---|---|---|
| 1,000 | 2 × Standard | 1 × Pro | Neon 0.5–4 CU always on |
| 5,000 | 2–4 × Standard, autoscaled; jobs on a leader or worker service; Redis for rate limits | Sticky sessions or a shared session store, then 2+ instances | PlanetScale (see DB-PLATFORM-MIGRATION.md), read replica for analytics |
| 20,000+ | Split API and worker services; queue (Cloudflare Queues or SQS) for email, publish and reconcile | Shard by workspace | Separate app-data cluster; per-heavy-app databases |
