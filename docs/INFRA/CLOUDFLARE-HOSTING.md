# Cloudflare hosting for generated apps

Status: implemented on branch `infra/cloudflare-hosting`, verified in staging, not yet switched on in production.
Directive: [DEVOPS_AND_CLOUD.md](DEVOPS_AND_CLOUD.md). Operations: [CLOUDFLARE-HOSTING-RUNBOOKS.md](CLOUDFLARE-HOSTING-RUNBOOKS.md).

The merchant journey is unchanged. The merchant describes the store, the agents build it, the merchant clicks Publish once, and the store is live at `<slug>.seltra.co`. What changed is where the built site lives. Before, Vercel built it from GitHub and the router proxied to `*.vercel.app`. Now Seltra builds it in the merchant's own isolated Cloudflare container, stores the immutable output in R2, and the same router serves it directly from Cloudflare's edge.

## 1. Discovery (current state, 1 Dec 2026)

| Area | Found | Notes |
|---|---|---|
| Cloudflare plans | Workers Paid, R2 Paid, Logpush, Images | **Workers for Platforms is not enabled.** The API returns "You do not have access to dispatch namespaces". |
| Workers | `seltra-subdomain-router`, `seltra-sandbox-gateway-dev`, `seltra-sandbox-worker` | The router owns `*.seltra.co/*`. The deployed router code matched the repository byte for byte. |
| Router bindings | `ROUTES` = R2 `seltra-routes`, `VISITS` = Analytics Engine `seltra_site_visits` | Compatibility date 2026-07-22, observability on. It was deployed by pasting into the dashboard (no config file). |
| R2 | `seltra-routes` (13 route records), `seltra-apps` (empty), `seltra-assets`, `seltra-assets-preview` | 10 live apps, 3 with a `.prev` rollback record. |
| DNS | `*.seltra.co` proxied CNAME; `*.preview.seltra.co` (sandbox previews); `core-dev.seltra.co` | Universal SSL covers `*.seltra.co`. |
| D1 / KV | `seltra-db` (D1); no KV | Not used by hosting. |
| Build sandboxes | Cloudflare Containers via `seltra-sandbox-gateway-dev` (one container per workspace, `standard-2`: 1 vCPU, 6 GiB) | The sandbox image ships Node 24 and npm, but not pnpm or yarn. |
| Source | GitHub App on org `Seltra-Cloud`, private repository per app, sha-verified saves | Repo-scoped, short-lived installation tokens. Confirmed in code. |
| Publish engine | Already existed: backend `Deployment` state machine (idempotency keys, publish lock, quotas, events), core `PublishOrchestrator`, R2 route records, hostname verification, rollback, rename, unpublish | Vercel was the only provider. |
| Generated apps | React + Vite + shadcn SPA. Data and auth come from the Seltra API and project services through browser-safe `VITE_SELTRA_*` variables. | No server functions, so every app is static output plus SPA routing. |
| Core and backend | Render (two services), unchanged | The dashboard stays on Vercel (out of scope). |
| Workers AI | Billed separately since 1 Dec 2026 | Models are unchanged. Per-run and per-workspace token caps already exist (`MODEL_MAX_TOKENS_PER_RUN`, `MODEL_MAX_TOKENS_PER_WORKSPACE`). |

## 2. Decision: static hosting on R2 behind the existing router

The doc's preferred runtime was Workers for Platforms with static assets. Discovery changed the trade-offs:

- **No server code to run.** Every generated app is a static Vite build that talks to the Seltra API. A Worker per app would add a script per merchant and a deploy API, and would run code that does nothing.
- **WFP is not on the account.** It is a $25/month add-on that has to be purchased.
- **R2 plus the existing router gives the properties the doc asks for:**
  - Each publish is an immutable prefix, so the "deploy" is writing files.
  - Activation is one atomic route-record write.
  - Rollback is a pointer change, with no rebuild.
  - Old builds stay available for version skew.
  - Serving uses the Worker that already handles every `*.seltra.co` request, so there is no extra hop and nothing new on the request path.
- **Cost:** static files served this way cost an R2 read on a cache miss and nothing on a hit. Storage is about $0.015/GB-month. There is no per-site fee.

The provider boundary is kept (`CloudflareHosting` and `VercelPublisher` behind one orchestrator). If a future app type needs server code, a Workers for Platforms adapter can be added behind the same interface without changing the merchant UX.

## 3. Architecture

```text
Merchant ─ Publish ─▶ Dashboard ─▶ Core /api/publish/start ─▶ Backend: begin (lock, quota, idempotency, Deployment row)
                                         │
                                         ▼
                         PublishOrchestrator (provider = cloudflare)
   1 save workspace to GitHub (private repo, sha verified) ─────────▶ GitHub Seltra-Cloud
   2 build in the merchant's own sandbox container:
       git HEAD == saved sha, tree clean ▸ install (warm: skipped) ▸ vite build → /workspace/.seltra-publish/<id>
       hash every file (source maps excluded) ▸ check index.html and its entry script
       upload straight from the sandbox to R2 with per-file presigned URLs (15 min, one key each)
       core HEADs every object, then writes manifest.json ───────────▶ R2 seltra-routes/sites/<app>/<deployment>/
   3 VERIFYING: manifest re-read and checked against the saved sha
   4 ACTIVATING: routes/<slug>.json ← v2 record (previous kept as .prev.json)
       prove https://<slug>.seltra.co/ serves x-seltra-deployment = this id
       prove /<entry>.js is served as JavaScript through the hostname; on failure restore the previous route
   5 finish LIVE (backend) ▸ prune artifacts beyond the retention set

Visitor ─▶ *.seltra.co / custom domain ─▶ seltra-subdomain-router
              route v2 (cloudflare) → R2 file (edge cache keyed by build) → SPA fallback / 404 / 304 / HEAD
              route v1 (vercel, legacy) → proxy to *.vercel.app (unchanged)
```

## 4. Resource map

| Resource | Name | Purpose | Status |
|---|---|---|---|
| Worker (prod) | `seltra-subdomain-router` | Serves every store and custom domain | Live. New version is in the repo, **not deployed yet** |
| Worker (staging) | `seltra-subdomain-router-staging` | Same code on workers.dev, test-host header enabled | Deployed 1 Dec 2026 |
| R2 (prod) | `seltra-routes` | Route records, host records, and now `sites/` builds | Exists |
| R2 (staging) | `seltra-routes-staging` | Staging routes and builds | Created 1 Dec 2026 |
| Containers | `seltra-sandbox-gateway-dev` | Workspace sandboxes; disposable build sandboxes for migrations and rebuilds | Exists (unchanged) |
| Config | `edge/subdomain-router/wrangler.jsonc` | Reproducible router deploys (prod and staging) | New |

Core environment (Render):

| Variable | Value | Meaning |
|---|---|---|
| `PUBLISH_PROVIDER` | `cloudflare` | Selects Cloudflare hosting. Defaults to `vercel` so nothing changes until it is set. |
| `R2_BUCKET_SITES` | (optional) | Separate builds bucket. Defaults to `R2_BUCKET_ROUTES`. |
| `VERCEL_TOKEN` | keep during the migration window | Allows rollback to Vercel-era deployments. Remove when Vercel is retired. |

The existing `PUBLISH_ENABLED`, `R2_*`, `GITHUB_APP_*`, `SANDBOX_GATEWAY_*` and `PUBLISH_PUBLIC_API_URL` stay as they are. The backend needs migration `20261201000000_cloudflare_hosting`, which only adds nullable columns.

## 5. Deployment engine (what was built)

| Requirement | Where |
|---|---|
| Persisted state machine (QUEUED → … → LIVE / FAILED), timestamps, error codes, idempotency keys, publish lock, quotas | Existing backend `Deployment` and `PublishEvent`; `provider`, `artifactKey`, `artifactChecksum`, `artifactFiles` and `artifactBytes` were added |
| Build, verify, persist source, create artifact, deploy, register hostname, verify production route | `core/server/src/publish/site_build.ts` and `orchestrator.ts` (`publishCloudflare`, `goLiveCloudflare`, `activate`) |
| Status, history, rollback, unpublish, rename | Existing APIs. Rollback to a Cloudflare artifact needs no rebuild (`activateCloudflareRollback`). |
| Destroy sandbox | Disposable build sandboxes are destroyed in `finally`. The workspace stage directory is always removed. |
| Clean up expired artifacts | `pruneSites` after each successful publish. It keeps the live artifact, the in-flight one and the 5 most recent verified (`retainedArtifacts`). |
| Provider adapters | `CloudflareHosting` (new) and `VercelPublisher` (legacy) behind `PublishOrchestrator` |
| Migration of existing apps | `PublishOrchestrator.migrate`, operator endpoint `/ops/publish/migrate` (service secret), `core/scripts/web/migrate-hosting.mjs` |
| Never READY before the public hostname is verified | Checks both `/` and the entry script through `<slug>.seltra.co`. A failure restores the previous route. |
| Failed deployment never replaces a healthy one | Nothing is routed before verification. The route is restored on a failure after the switch. |

## 6. Security model

- **Build isolation.** A publish builds in the merchant's own workspace container, which already holds only that merchant's code. A migration or rebuild uses a fresh container that is destroyed afterwards. It has no model or engine credentials, only random throwaway runtime secrets.
- **No long-lived credentials in the sandbox.** Uploads use one presigned PUT URL per file. Each URL is valid for 15 minutes and works for exactly one key under the deployment's own prefix, so a malicious build cannot write anywhere else. The clone for a rebuild uses a read-only, single-repository installation token. It is passed as a one-shot git header, never written to disk, and revoked right after the clone.
- **Core decides what is servable.** The sandbox's file list is checked for safe names, sizes and count limits. Every uploaded object is verified with HEAD. The manifest is written by Core, never by the sandbox. Content types are decided by the router from the extension, not by anything the sandbox uploaded.
- **No source leak.** Source maps (`*.map`) are never uploaded. Only the `VITE_SELTRA_*` allowlist is baked into a build, and each value is shape-checked (publishable keys only).
- **Router.**
  - Route records are validated field by field.
  - A malformed record is ignored, so a bad record can't point a hostname at an arbitrary prefix.
  - Paths are decoded and rejected on `..`, NUL or backslash.
  - Only GET and HEAD are served.
  - Responses carry `x-content-type-options: nosniff`, `referrer-policy` and HSTS.
  - Unknown hosts are never served.
  - The staging test-host header works only when `STAGING_TEST_HOSTS=true`, which is never set in production.
- **Operator endpoint.** `/ops/publish/migrate` requires the core service secret (timing-safe compare) and returns 404 otherwise. It is disabled unless Cloudflare hosting is active.
- **Tenant isolation of data** is unchanged: project services enforce RLS per app. Hosting is static and holds no tenant data.

## 7. Migration plan (Vercel → Cloudflare)

1. **Deploy backend** with migration `20261201000000_cloudflare_hosting`. It is additive and safe while Vercel is still active.
2. **Deploy the router** (`npx wrangler deploy` in `edge/subdomain-router`). It is backward compatible: Vercel-hosted stores keep proxying. Run the V4 smoke comparison before and after.
3. **Deploy Core** with `PUBLISH_PROVIDER=cloudflare` and keep `VERCEL_TOKEN`. New publishes go to Cloudflare.
4. **Canary.** Publish one test store end to end, then roll it back and forward.
5. **Migrate the 10 live stores in batches:** `node scripts/web/migrate-hosting.mjs --core <core> --all` (dry run), then add `--execute --batch 2`. Each store rebuilds its exact live revision, is verified and switched, and keeps its Vercel route as `routes/<slug>.prev.json`.
6. **Watch for 7 days.** Check router errors and merchant reports. Rollback for any store is one route restore (runbook 4) or the merchant's Restore button.
7. **Retire Vercel** once no route record has `origin` ending in `.vercel.app`:
   - remove `VERCEL_TOKEN`
   - disable Vercel auto-deploys for the generated-app projects
   - cancel the generated-app usage

   Keep the dashboard project, which is out of scope.

## 8. Cost model

The prices below were read from Cloudflare's pricing pages on 1 Dec 2026 and must be re-checked before relying on them.

| Item | Rate | Seltra usage estimate |
|---|---|---|
| Workers Paid | $5/month: 10M requests and 30M CPU-ms included, then $0.30/M requests and $0.02/M CPU-ms | The router already runs on every store request. Serving from R2 removes the proxy hop and adds no new Worker. |
| R2 storage | $0.015/GB-month (10 GB free) | About 2–5 MB per build × (live + 5 retained) ≈ 30 MB per app. 1,000 apps ≈ 30 GB ≈ **$0.45/month**. |
| R2 reads (Class B) | $0.36/M (10M/month free) | Only on edge-cache misses (the cache is keyed by build). Example: 50M page loads/month at about 5% miss with 8 files each ≈ 20M reads ≈ **$3.60**. |
| R2 writes (Class A) | $4.50/M (1M/month free) | About 40–80 PUTs plus HEADs per publish. 5,000 publishes/month ≈ 0.4M, inside the free tier. |
| Containers (publish builds) | $0.000020/vCPU-s, $0.0000025/GiB-s memory, $0.00000007/GB-s disk; 375 vCPU-min and 25 GiB-h included | A publish reuses the warm workspace container (it is already running), adding about 20–60 s of build CPU. A migration or rebuild runs a fresh `standard-2` for about 1–2 min, roughly $0.01–0.03 per build. |
| Egress | R2: free. Containers: $0.025–0.04/GB beyond the included amount | npm downloads during installs only. |
| Workers for Platforms | $25/month | **Not needed.** |
| Vercel (generated apps) | Current plan and seats | **Removed** after the migration window. |

- **With startup credits (mode A):** the above is drawn from credits. Workers AI is excluded and billed separately.
- **Without credits (mode B):** the same code and architecture; only the payer changes. At 1,000 active stores the hosting-specific cost is in the low tens of dollars a month. It is dominated by the existing Workers Paid base and the container minutes for builds.

Controls to configure in the dashboard (they need account access; see "Open items"):

- Billing notifications at 50%, 75% and 90% of the monthly budget.
- A separate Workers AI usage notification.
- A Workers usage notification on the router.

## 9. Test report

### Automated

| Suite | Result |
|---|---|
| Core gateway, all suites (`npx vitest run --config server/vitest.config.ts` in `seltra-web/core`) | 16 files, 157 tests passed (25 new for Cloudflare hosting). These tests had not been running before: the desktop config only included `src/**`, so `server/vitest.config.ts` was added. |
| Backend: `publish.service.test.ts` | 35 passed (6 new: Cloudflare go-live, patch validation, rollback eligibility, migration pinning, retention) |
| Router: `npm test` | 26 passed (12 new: SPA, caching, version skew, traversal, ETag/HEAD, methods, malformed records, custom domains, staging guard) |
| Typecheck | Core gateway and backend clean |

### Staging end to end (real Cloudflare)

`site_build.remote.test.ts` builds a real `Seltra-Cloud` repository at its exact head in a disposable container, uploads it to `seltra-routes-staging`, routes a disposable hostname and fetches through `seltra-subdomain-router-staging`. It deletes everything it created.

Run on 1 Dec 2026 against `Seltra-Cloud/seltra-fc256ca0537f-app1` @ `264309087653` (a live merchant store: 20 files, 6.6 MB). **Result: PASS.**

| Stage | Measured |
|---|---|
| Fresh build container start (cold) | 31.0 s |
| Clone exact revision (read-only token) | 5.8 s |
| Dependency install (cold) | 25.7 s |
| `vite build` | 5.9 s |
| Hash and verify output | 1.6 s |
| Upload 20 files (sandbox → R2, presigned) and verify each | 3.8 s |
| **Cold rebuild total** (migration / disaster rebuild) | **76.6 s** |

| Request through the staging router | Status | Time (from the operator's machine) |
|---|---|---|
| `/` first request (R2 read, edge cache miss) | 200 `text/html`, `max-age=0, must-revalidate` | 1,115 ms |
| `/` again (edge cache hit) | 200 | 50 ms |
| Entry script, 613 KB | 200 `text/javascript`, `immutable` | 553 ms, then 286 ms |
| Deep link `/products/some-item` | 200 (app shell) | 242 ms |
| Missing hashed asset | 404 `no-store` | 473 ms |

The time measurements come from a single run and the operator's own connection. They show the path works and give orders of magnitude; they are not a latency SLO. Measure from representative West African networks before quoting numbers (DEVOPS_AND_CLOUD §8.1).

**Merchant publish estimate.** A normal publish builds in the merchant's already-running, already-installed workspace. It skips the container start and the install, so the measured build, verify and upload stages total about **11 s**, plus the source save and hostname verification (seconds). The Vercel path re-cloned and re-installed on every publish; its baseline was not measured here, so record both during the canary. Both the cold rebuild and the warm publish are well inside the 5–7 minute target.

**Defects the staging run found and fixed before production:**

1. npm installs in the sandbox needed `--legacy-peer-deps` to match how the runtime installs (shadcn peer ranges).
2. The `@swc/core` native addon refuses its cache in the sandbox, so the build passes the same safe skip flag the sandbox image sets.
3. `R2Store.head` read compressible objects as 0 bytes, because `fetch` asks for gzip and R2 then omits `Content-Length`. It now requests identity encoding. This also protected the existing snapshot size checks, which use the same method. A real-R2 regression test was added (`r2.remote.test.ts`).
4. The router's "hashed asset" rule matched hyphenated image names (`product-photo-…-crate.jpg`), which would have cached replaceable images for a year. It now matches Vite's 8-character hash only.

## 10. Launch readiness and known limitations

**Ready:**
- Code is complete with tests.
- Real end-to-end staging passes.
- Runbooks are written, and so is reproducible router config.
- The migration tool and the rollback path (merchant Restore, operator route restore, Vercel kept during the window) are in place.

**Production cutover needs, in order (§7):**
1. Backend deploy with the additive migration.
2. Router deploy.
3. `PUBLISH_PROVIDER=cloudflare` on Core.
4. A canary publish.
5. Migration of the 10 live stores.
6. Billing alerts.

**Known limitations:**
- **Static apps only.** This is true for every generated app today. An app that needs server code must not be published this way until a Workers for Platforms or Worker adapter exists. The build checks for an `index.html` with a built entry script, so a non-SPA output fails clearly rather than going live broken.
- **No byte-range requests.** Video seeking on very large media falls back to a full download. None of today's apps rely on it.
- **Custom domains are unchanged.** They already work: the router's host records point at the same route records, so they follow the store to Cloudflare automatically.
- **Migration state is in memory.** `migrationStatus` lives in the Core process. The `Deployment` table is the durable record. If Core restarts mid-migration, re-run the script: it skips migrated stores, and a half-finished attempt never changed the live route.
- **Latency SLO.** No SLO is claimed until it has been measured from West African networks.
