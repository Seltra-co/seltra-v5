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
| Every builder slot is taken | Core gives the new merchant the slot of the workspace idle the longest (never one that is building). It only answers `429 WORKSPACE_CAPACITY` when every slot is actually building. See §7. |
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

## 7. Builder slots (Core) — added 2026-12-15

### The incident

On 2026-12-15, the live Core on Render refused every merchant page with `websocket_upgrade_failed` `429 WORKSPACE_CAPACITY` ("Builder capacity is full"). In the same logs, `modelQueue` was 0/0 and there were no 5xx errors: nothing was building.

Cause:
- `MAX_ACTIVE_WORKSPACES` was unset, so it used the default of **4**.
- A workspace only gave back its slot after 30 minutes with **no page connected**.
- Four dashboard tabs left open, even in the background, held all four slots indefinitely. Everyone else was turned away.

### What a slot is

A slot is a workspace that Core is currently serving: its page connection, RPC calls, preview and AI model calls. `MAX_ACTIVE_WORKSPACES` is how many merchants can be **in the builder at once**, not how many accounts exist.

The build itself runs in a Cloudflare container (`standard-2`). Core only keeps bookkeeping for each slot, so slots are cheap for Core. The container stops itself after 30 minutes of inactivity (10 until 2026-12-15) (`INACTIVITY_TIMEOUT_MS` in `core/edge/sandbox-gateway/src/index.js`). Cloudflare bills only while a container runs, so raising the limit costs nothing by itself.

### How slots are freed now

Code: `core/server/src/tenant_runtime_supervisor.ts`, wired in `main.ts`. Page side: `frontend/lib/core/events.ts`.

1. **A building workspace is never freed.** "Building" means any of:
   - a build turn is running (`turnActive`);
   - the page left mid-turn and Core is still watching it finish (`detached`);
   - the sandbox called the AI model in the last 3 minutes (`MODEL_ACTIVITY_GRACE_MS`).
2. **A full builder takes the longest-idle slot before refusing anyone.** At capacity, Core frees the workspace idle the longest. It skips any workspace that is building or was used in the last 2 minutes (`RECLAIM_MIN_IDLE_MS`). `429 WORKSPACE_CAPACITY` now happens only when every slot is really in use.
3. **An open tab is freed after 15 minutes idle.** Setting: `WORKSPACE_CONNECTED_IDLE_TTL_SECONDS`, default 900. A workspace with no page open is still freed after `WORKSPACE_IDLE_TTL_SECONDS` (1800).
4. **What counts as activity:** RPC calls, preview loads, publish actions, warming the workspace, page messages and AI model calls. The page's 22-second keep-alive ping does **not** count. Status polling (`/api/queue/status`, `/api/publish/status`) does not use a slot.
5. **The page parks instead of retrying.**
   - When Core frees a slot that still has a page open, it closes that page's connection with code **4000** ("Workspace idle").
   - The page then stops retrying and shows no outage banner.
   - It reconnects on the merchant's next focus, tab switch, tap, click or key press, and before any message is sent.
   - Reconnecting is safe: sandbox secrets are derived from the workspace identity, and starting a sandbox is idempotent on the Worker. So the same container (or a restored one) comes back with the merchant's saved work.

Log events:
- `workspace_slot_released`, with `reason` (`idle` or `reclaimed`), `connectedPages`, `idleForMs`, `active` and `max`;
- `core_connection_parked`, in the browser console.

### Settings (Render → Core service → Environment)

| Variable | Set to | Default |
|---|---|---|
| `MAX_ACTIVE_WORKSPACES` | **150** recommended (100 set 2026-12-15) | 4: too low for production; always set it. Keep it about 50% above the expected peak |
| `MODEL_GLOBAL_MAX_CONCURRENT` | leave at the default | 100 (was 40) |
| `WORKSPACE_CONNECTED_IDLE_TTL_SECONDS` | leave at the default | 900 (15 min) |
| `WORKSPACE_IDLE_TTL_SECONDS` | leave at the default | 1800 (30 min) |

Sizing:
- Plan for the **peak number of merchants building at the same time**, not total users. With 1,000 users, 100 covers a busy peak.
- Raise it when `workspace_slot_released` with `reason: "reclaimed"` shows up often at peak, or when any `WORKSPACE_CAPACITY` appears.
- Cloudflare's account cap is not the limit at this size: 60 TiB of memory, about 10,000 `standard-2` sandboxes at once. Our Worker uses the `durable_object` scheduling policy, so the `max_instances` default of 20 does not apply.

### The launcher passes only listed settings to Core

Render starts Core with `render:start`, which runs `scripts/web/dev.mjs`. That launcher builds the gateway's environment from an explicit list. **A Core setting set on Render does nothing unless it is in that list.** Until 2026-12-15, `MODEL_GLOBAL_MAX_CONCURRENT`, `MODEL_QUEUE_MAX_WAIT_MS`, `WORKSPACE_CONNECTED_IDLE_TTL_SECONDS`, the upload limits and the R2 API token were silently dropped. When adding a setting to `server/src/config.ts`, add it to the launcher too.

### Builder load test (2026-12-15)

Local stack against the dev sandbox Worker (separate from production). Each virtual merchant signs in, loads the dashboard, gets a builder session and ticket, opens Core's events socket, waits for the builder to be ready (`web:session`), stays on the page, then idles. Script: a throwaway load test with disposable merchants (`@loadtest.example.test`), removed afterwards.

| Merchants opening at once | Ready (median / worst) | Failures | Notes |
|---|---|---|---|
| 10 within 10 s | 39 s / 83 s | 0 | New stores; slots released when idle |
| 25 within 10 s | 23 s / 45 s | 0 | Sandbox start 8–12 s, then about 10 s of backend round trips (slow only from this PC) |
| 100 within 20 s (before fixes) | 27 s / 40 s | 35 | 27 locked out with "Invalid websocket ticket", 8 credit reads failed with "Unable to start a transaction" |
| 100 within 20 s (after fixes) | 19 s / 50 s | 6 | All 6 were `WORKSPACE_CAPACITY` (429): 101 builders open for 100 slots, none idle yet. Expected; production needs headroom |

Fixed after the 100-merchant run:
- Ticket redemption reported any failure (busy database, slow Engine key lookup) as "Invalid websocket ticket" (401). Core does not retry a 401, so the socket was refused and the page had to start over with a new ticket, backing off up to 8 s each time and showing "could not reconnect" after 2 minutes. Now only a forged, expired or reused ticket is 401; anything else is 503, which Core retries at once with the same ticket. The entitlement is read before the single-use ticket is claimed, so that retry works.
- Prisma interactive transactions waited only 2 s for a connection. Now 15 s (finish within 20 s), and the Neon pool default is 25 connections per instance instead of 15.
- `MODEL_GLOBAL_MAX_CONCURRENT` default 40 → 100. Each model's per-minute limit still applies.
- The backend's `inFlight` metric counted every abandoned request forever (it rose by about 20 an hour in production). Abandoned requests are now counted as `aborted` and logged as `http_request_aborted`.

What still makes merchants wait: a cold sandbox start. In production on 2026-12-15, a sandbox that was still running started in under 1 s; a new store in 6–9 s; a returning store whose sandbox had slept (after 10 minutes without use) often in 30–43 s. That wait does not depend on how many merchants are online. Options, in order of effect:
1. Keep sandboxes awake longer than 10 minutes (`INACTIVITY_TIMEOUT_MS` in the sandbox Worker). Done on 2026-12-15: raised to 30 minutes. An idle `standard-2` sandbox costs about $0.06 an hour (6 GiB memory at $0.0000025 per GiB-second plus disk; CPU is billed only while used), so 20 extra minutes for 100 merchants a day is about $2.
2. Make the sandbox image smaller (Chromium and Playwright are in every image), so a host that has not cached it starts faster.
3. Keep showing the last good preview while the sandbox wakes (already in place).

### Before running more than one Core instance

Slots are counted per Core instance, in memory. With several instances, each one has its own `MAX_ACTIVE_WORKSPACES`. Pages also need sticky sessions until session state is shared (see §3 and §6).
