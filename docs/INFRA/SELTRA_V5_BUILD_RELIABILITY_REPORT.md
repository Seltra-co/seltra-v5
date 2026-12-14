# Seltra V5 — Build reliability and speed: report

Response to `SELTRA_V5_BUILD_RELIABILITY_AND_SPEED_DIRECTIVE.md`. Date: 10 December 2026. Base: `main` at `16741cb7`.
All changes are local and uncommitted. Nothing was pushed, deployed, or changed in production. Figma import was not touched.

**Status in one line:** five root causes found and fixed in code, with tests. The timed browser scenarios (T1–T12), the acceptance criterion, **have not been run yet**, because they need the owner's approval to use remote resources (section 11).

---

## 1. Regression diagnosis

| # | What broke | Root cause | Evidence |
|---|---|---|---|
| R1 | GitHub repositories missing for generated apps; work not saved | Core saves an app (GitHub, then R2 snapshot) only when it **forwards** the turn's `chat:response:end` frame to an open browser. In `/api/events`, the frame handler returned early when the browser socket was closed, and closing the browser socket also closed the runtime socket. A merchant who reloaded, lost connection, or closed the tab during a build never got a save, so no repository, no snapshot and no `run.worker.completed`. The run then stayed "running" until the 15-minute reaper. | `core/server/src/main.ts` (proxy, before this change); documented as unfixed in `docs/resume-state.md` §3 on 2 December. The runtime keeps the detached chat running (`src/web/rpc_server.ts`, `session_detached`), so the build finished and the save was skipped. |
| R2 | Slowness and database load while a project is open | The Publish panel polls status every 2 s, two requests per poll. Each called `getPublishCoreSession`, which minted a **new** Backend session every time, uncached: about 3 DB round trips (≈515 ms) and a JWT signature per call. | `evidence-prod-logs.md`: 37 `POST /api/v5/builder/session` in 36 s for one project, `totalDbMs` 514–634 each. |
| R3 | Stuck "Thinking" after a reload | The dashboard's run watcher only reacted to terminal run states, so a reattached run whose turn had already ended kept spinning. | `page.tsx` run watcher; `docs/resume-state.md` §3 step 2. |
| R4 | Credit limit enforced too late | Credits were reserved at the first **model call**. By then the sandbox was awake, the prompt had been dispatched to the agent and attachments were being parsed. | `main.ts` model proxy (`runBudgets.begin`); the RPC dispatch route had no check. |
| R5 | Project limit could be exceeded; duplicate projects | `createCoreWorkspace` counted projects, then created one, with no lock. Two quick clicks both passed (2 projects on Free; more than 3 on Pro) and a double click created two projects. | New test `project-create-limit-race.test.ts` fails 3 of 4 on the old code and passes on the new. |
| R6 | Slow return to a project | No built preview is stored for an unpublished app. The R2 snapshot is **source only** (`git ls-files`), so every return needs wake, restore, install and dev-server start before anything shows. | `durability/snapshot.ts`; published builds exist only under `sites/` for published apps. |

Not regressions but found on the way:
- `sandbox_git.test.ts` fails on Windows with `EPERM` while deleting temp folders. It fails the same way on the untouched code (6–13 failures, varies between runs).
- The local Backend `.env` has `PAYMENT_PROVIDER=paystack`; the code default and the directive say Moolre (section 6).

## 2. Recovery: changes made (smallest safe set)

| Fix | Change | Files |
|---|---|---|
| R1 | When the browser leaves during a running turn, the gateway keeps listening to the runtime (forwarding nothing) until the turn ends, for at most the existing 10-minute resume window. The end frame then saves to GitHub/R2 and records `run.worker.completed` as before. If the window runs out first, it saves what exists. A reconnecting browser resumes exactly as before: the runtime supersedes the old socket. | `core/server/src/main.ts` |
| R2 | The Publish panel uses the page's session cache. The cache now expires a token a minute before it does, and `CoreClient` uses the token's real expiry instead of "now + 10 min". | `frontend/app/(dashboard)/dashboard/page.tsx`, `frontend/lib/core/client.ts` |
| R3 | The run watcher ends the spinner when the run shows `run.worker.completed` older than 20 s (finished), or no events for 3 minutes (no worker). | `page.tsx` |
| R4 | **Preflight at dispatch.** Order: identity and entitlement → mode → attachment quota → atomic credit hold → only then is the prompt forwarded to the sandbox. Plan and Build are metered; Chat stays on its free policy. The hold is the **same** one the model proxy uses (key `workspace-<UTC day>`), so nothing is reserved twice; an unused hold is returned after 2 minutes. Refusals are structured: `CREDIT_LIMIT` (402), `CREDITS_HELD` (409), `CREDIT_CHECK_UNAVAILABLE` (503). The dashboard shows the reason, puts the prompt and files back in the composer, and refreshes the credits card. | `core/server/src/dispatch_preflight.ts` (new), `run_budget.ts` (`hold`), `main.ts`, `page.tsx` |
| R5 | Count and create under a per-owner transaction lock (`pg_advisory_xact_lock`). The same prompt within 60 s returns the project the first request made. | `backend/src/store/store.service.ts` |
| R6 | **Last-known-good preview in an R2 partition** (owner's direction: use R2 with a partition). See section 7. | `core/server/src/durability/last_good_preview.ts` (new), `persistence.ts`, `gateway.ts`, `publish/site_build.ts`, `main.ts`, `page.tsx` |
| §6 | The agent no longer tells merchants to "connect Paystack"; it points to Seltra Payments and mentions payments only for apps that take them. | `core/src/prompts/local_agent_prompt.ts` |

Already in place and kept: durable run IDs, idempotency keys and one active run per project (`backend/src/build/run.service.ts`); the stale-run reaper; idempotent, retried (10/30/90 s) GitHub saves with private-only repositories (`durability/persistence.ts`, `github_app.ts`); one save at a time per workspace; idempotent sandbox allocation.

## 3. Mode workflow report

**Read from code; not yet exercised in the browser.**
- **Build** (default): dispatch → planning questionnaire / blueprint approval for a first build → implementation → run evidence (build in sandbox) → save. Now also preflighted (R4) and saved even if the browser leaves (R1).
- **Plan**: `requestedChatMode: 'plan'`; uses `write_plan` / `exit_plan`. A continued Plan chat is handed to Build with the plan in context (`page.tsx` `continuingPlan`). Metered, so it is preflighted.
- **Chat** (`ask`): free, rate-limited per user, read-only tools, cached store index. Never preflighted for credits, never routed into Build.
- **Gap (not built):** the directive's "two distinct UI directions" step. The blueprint holds a single `design_direction` (`write_app_blueprint.ts`). Adding a two-option chooser is a product change to the blueprint schema and the approval card. It is the next feature item once the core flow is verified.
- **Hand-off payload:** Plan → Build passes the approved blueprint and plan text, not a versioned structured hand-off with the fields §4 lists. Not changed here.

## 4. Merchant capability map

| Area | Existing Seltra capability (code) | For a generated app |
|---|---|---|
| Store, products, catalogue | Merchant dashboard; `GET /storefront/:slug/products` | Read the real catalogue; never duplicate it |
| Orders, customers, sales | `payment/orders`, `payment/customers`, `payment/sales`, order agent | Orders created by storefront checkout appear here |
| Payments, disbursements | `payment/ledger`, `payout-options`, `disbursement/request` + `confirm` (Payments tab) | Unchanged; generated apps never touch disbursements |
| App accounts (merchant-app auth) | `app-services/v1/auth/*` (register, login, magic link, Google OAuth, verify, reset) | Separate from Seltra platform auth |
| App data and files | `app-services/v1/collections/*`, `files`; schema `seltra_apps` with RLS | App-specific business data |
| Capability detection | `project-services/capabilities.ts` (static / data / auth / commerce / marketplace) | Decides what is provisioned; weak signals ask instead of provisioning |

Separate CRM/admin apps (T12) use the same services: auth plus collections for app data, and the storefront API for store data. Roles beyond owner/admin/staff in the services' access modes, audit history and credential rotation were not reviewed in depth here.

## 5. Full-stack integration report

Generated apps get a client (`src/lib/seltra.ts`) for auth, data and files through `VITE_SELTRA_API_URL` and `VITE_SELTRA_STORE_SLUG`. In the editor preview a browser-only test store is used, with a visible notice. Production needs `PROJECT_DATA_DATABASE_URL`, per `docs/INFRA/PROJECT-SERVICES.md`. No changes were made here. T2 is not yet run.

## 6. Payment integration report (updated: Moolre is live for generated apps)

**What was wrong**
- `POST /storefront/:slug/checkout`, the checkout every generated app uses, called **Paystack directly**.
- Stored apps read the payment address as `url`, `checkoutUrl`, `redirectUrl` or `paymentUrl`. The backend returned only `authorizationUrl`, so **most stored apps never reached a payment page**. They either recorded a browser-only order or showed "confirmed" with no payment.
- One app (`4a70…`) ignored the answer entirely and recorded a made-up "MLR-…" payment reference.
- One app (`fc256…`) sent a `metadata` field, which strict validation refused (400).
- No app called `orders/confirm`.
- The existing Moolre callback credited orders from the callback body, with no signature check.

**What changed (backend)**
- **Checkout:** with `PAYMENT_PROVIDER=moolre`, checkout creates a pending order (`sf_…` reference, server prices) and a Moolre payment page for the server total (`expiration_time` 60 min, idempotency key = reference). It returns the page under every name the apps read: `url`, `checkoutUrl`, `paymentUrl`, `redirectUrl`, `authorizationUrl`, `authorization_url`.
- **Return address:** after paying, Moolre sends the customer to **Seltra's payment confirmation page**, `${FRONTEND_URL}/store/<slug>/order/success?reference=…&return=…`, on the Seltra domain. A published app owns every path on `<slug>.seltra.co`, so the page cannot live there.
  - The page verifies the payment (`/payment/verify`, the same one-time settlement as below).
  - It now says "Confirming your payment" until the payment is confirmed, instead of "Order confirmed" straight away.
  - "Continue shopping" leads back to the app: its `callbackUrl`, or failing that the page's `Origin`, with `reference` and `trxref` added. Only https addresses are accepted, or http on localhost.
- **Request body:** `metadata` is accepted (and ignored for pricing). A product **slug** is accepted in place of an id, within the store only.
- **Settlement (`PaymentService.settleMoolreOrder`):**
  - A callback is only a trigger. Every payment is confirmed with Moolre's **Payment Status** API.
  - The paid amount must equal the order total (± 0.01), or the order is held as `review`.
  - The merchant is credited **once**, under a per-order advisory lock inside a transaction.
  - Stock and the customer record change only after payment.
  - It is shared by `orders/confirm`, the callback, the old success page, and a **reconciler**: every 2 min, unpaid `sf_` orders aged 1 min to 48 h. `MOOLRE_RECONCILE=false` turns the reconciler off.
- **Callback:** verifies `X-Moolre-Signature` (HMAC-SHA256 of `t.rawBody` with `MOOLRE_WEBHOOK_SECRET`, 5-minute window, constant-time) when the secret is set, and rejects bad signatures with 401. The raw body is now captured for `/webhooks/moolre`.
- **Moolre client:**
  - Payment Status sends `X-API-PUBKEY`, as documented, and `idtype` as a number.
  - Requests have a 30 s timeout.
  - A loopback `callback` is left out, because Moolre refuses it.
  - The amount is sent with 2 decimals, in the order's currency.
- **Paystack path:** kept for `PAYMENT_PROVIDER=paystack`. It now also returns the URL aliases.
- **Builder guide** (`core/src/prompts/guides/seltra-services.md`): the response shape, the redirect, the `orders/confirm` polling contract, and "never show paid before confirm; no payment SDKs or keys".

**Stored apps (durable code)**
- I checked all 21 repos in Seltra-Cloud. None references Paystack. 8 take payments.
- After the backend change, 7 of the 8 redirect to Moolre unchanged. The 8th needed a code fix.
- Each of the 8 got a patch:
  - `src/lib/seltra-payment-return.ts` plus one line in `main.tsx`. On return it calls `orders/confirm` (polling up to 2 min), shows a small notice, and clears that app's cart key only after confirmation.
  - `4a70…`'s checkout now sends mobile money and card payments to the payment page and shows server errors, instead of recording a fake paid order.
- **Build check:** `npm install --legacy-peer-deps`, then `tsc` and `vite build`, for all 8. The builds pass. `tsc` is clean on 7; `4a70…` has 1 type error that is also in its original code.
- **Not pushed:** GitHub answered **403** for the account used here, which can read Seltra-Cloud but not write to it. The patches are committed locally and saved in `docs/INFRA/app-patches/moolre-payment-return/` (one `git am` patch per repo). Published sites need a republish after the push.

**Sandbox verification (10 December 2026, `MOOLRE_SANDBOX=true`, no real money)**
- **Run 2, through the Seltra confirmation page:**
  - After the sandbox "Success", the browser landed on `localhost:3000/store/sika-botanics/order/success`. It showed "Confirming your payment", then "Order confirmed · GHS 35.00" with the reference.
  - The settlement was logged once (`source: verify`).
  - "Continue shopping" pointed to `http://localhost:5173/checkout/complete?reference=sf_…&trxref=sf_…`.
- **Run 1, the earlier direct return to the app:**
1. I started a checkout through the running backend: store `sika-botanics`, one product at GHS 35. The answer was `provider: moolre`, with a payment page on `sandbox.moolre.com`.
2. `orders/confirm` before payment → `pending`.
3. In Chrome I paid with the sandbox success number `0240000111` (MTN), the code the sandbox displayed, and the outcome "Success". Moolre returned the browser to the app address with our `reference` and `trxref` (it also appends `status` and its own second `reference`).
4. `orders/confirm` → `paid`, twice, with one `moolre_order_settled` log line.
5. The dev database shows one ledger credit of 35.00, `merchantAmount` 35, a customer linked, and the timeline `checkout_started` → `paid`. This test order remains in the dev store `sika-botanics`.

**Still open**
- **Personal email on the payment page:** Moolre shows the account's business email (`MOOLRE_BUSINESS_EMAIL`, or the API user) to customers. It is currently a personal address. Set a Seltra support address.
- **Callbacks need a public HTTPS address:** `SELTRA_BASE_URL` is unset locally, so callbacks are omitted there and settlement relies on confirm and the reconciler. In production, check that `SELTRA_BASE_URL` is the public API, and set `MOOLRE_WEBHOOK_SECRET` (wallet secret) for signature checks.
- **Go-live:** work through Moolre's go-live checklist. That means live keys in the secret manager, `MOOLRE_SANDBOX` unset, and one small real collection plus reconciliation, done by the owner.
- **Not tested here:** card payments (the sandbox page offers mobile money only), the failure and pending paths in the browser (covered by unit tests), and a signed callback from Moolre itself (needs a public URL).

## 7. Sandbox lifecycle report

States: **running** (gateway holds a runtime, sessions > 0) → **idle** (no sessions; the gateway forgets it after `WORKSPACE_IDLE_TTL_SECONDS`, default 1800 s) → **asleep** (Worker stops the container after inactivity) → **destroyed** (`SANDBOX_IDLE_REAP_MINUTES`, 240 locally, or explicit destroy). The durable state is the GitHub repository (source of truth) plus the R2 snapshot. A fresh sandbox is restored from GitHub, then R2, by `onRemoteReady`; allocation is idempotent.

**New: last-known-good preview**
- **Capture:** after each successful save, the saved revision is built once more with the publish pipeline (`buildSite`: exact-tree check, install if needed, `vite build` into a stage folder, presigned upload, per-object verification, Core-written manifest). The output goes to `previews/<workspaceKey>-app<id>/<sha>/`, and `previews/<workspaceKey>-app<id>/latest.json` then points at it.
  - A failed build leaves the pointer on the previous good version.
  - If the merchant changed files while the build ran, the result is discarded.
  - The current and previous builds are kept; older ones are deleted.
  - It runs in the background and never blocks or fails a save.
- **Serve:** `GET /api/preview/last-good?appId=` returns a tokenised URL on a separate preview host, `ws-<key>-app-<id>-lg`, with the same preview-token and cookie auth as the live preview. That host serves files straight from R2, with SPA fallback, and **never wakes a sandbox**. Hashed assets are cached; the page itself is revalidated.
- **Isolation:** the public subdomain router only serves keys matching `^sites/...`, so `previews/` cannot be reached publicly. Publish pruning only touches `sites/`.
- **Dashboard:** on opening a project it fetches the URL and shows the last saved version in the preview pane, with a "live preview is starting" badge, until the live preview is on screen.
- **Config:** bucket `R2_BUCKET_PREVIEWS`, else the sites bucket, else the routes bucket. **Turn off** with `LAST_GOOD_PREVIEW_ENABLED=0`.
- **Not measured yet:** time to last-good preview, wake, recreate and edit-ready (T7).

## 8. Timed browser test report

**Not run.** No timings are reported because none were measured. T1–T12 need the local stack, the `core-dev.seltra.co` tunnel, the dev sandbox gateway, model calls (credits), and private repositories created in the **Seltra-Cloud** organisation. The directive requires approval for that (rules 8–9, section 10). Also, the test account is Free (1 project), so each fresh build needs the previous project deleted.

## 9. Automated test report (run 10 December 2026)

| Suite | Result |
|---|---|
| Backend `npm test` (Jest) | 345 passed, 61 skipped, 0 failed |
| Backend project-limit race (new) | 4/4 (old code: 3 of 4 fail) |
| Core gateway server (Vitest, excluding `*.remote.test.ts`) | 223 of 229 pass (23 of 24 files). The 6 failures are all in `sandbox_git.test.ts`, a pre-existing Windows `EPERM` issue |
| New: dispatch preflight + `RunBudgets.hold` | 9/9 |
| New: last-good preview | 8/8 |
| Persistence incl. new save-hook tests | 21/21 |
| Publish (site build, orchestrators, rename) | all pass |
| Core agent prompt tests | 51/51 |
| New: storefront Moolre checkout (signature, return URL, slug, settle-once under concurrency, amount mismatch, failed, wrong store) | 16/16 |
| Backend `npm test` after the payment work | 360 passed, 61 skipped, 1 failed (`hero-nav-builder.agent.test.ts`, which passes 28/28 alone: load-related flake) |
| Moolre sandbox (real API) | link created, pending, then paid after a sandbox Success; credited once (section 6) |
| Gateway `tsc`, frontend `tsc` | clean |
| Frontend ESLint (dashboard page) | 0 errors (27 existing image warnings) |

Not written: an automated test for the gateway's detached-turn watch. The `/api/events` proxy lives inside `main.ts` and has no harness; it is to be verified in the browser (reload during a build).

## 10. Change summary, risks, rollback

Files: 10 modified, 5 new (listed in section 2). About +414 / −31 lines in existing files.

| Change | Risk | Rollback |
|---|---|---|
| Detached turn watch | A runtime socket stays open up to 10 min after the browser leaves mid-turn (bounded, one per session) | Revert the `turnActive`/`detached` block in `main.ts` |
| Dispatch preflight | A Backend outage now refuses metered sends at once (503, prompt kept) instead of failing at the first model call | `RUN_BUDGET_ENABLED=0` disables holds (also at the model proxy), or revert the block in the RPC route |
| Session cache | A token is reused for up to 9 minutes; expiry is handled by refresh | Revert `getPublishCoreSession` |
| Project lock | One extra transaction per project creation | Revert `createCoreWorkspace` |
| Last-good preview | One extra build per saved turn inside the merchant's sandbox (background), plus R2 storage (2 builds per app) | `LAST_GOOD_PREVIEW_ENABLED=0` |

## 11. Outstanding blockers (owner decisions)

1. **Approve live browser runs (T1–T12)** with the local stack against the dev sandbox gateway, dev Neon DB and model providers. These create private repositories in **Seltra-Cloud** and spend credits. Also: delete the current Free-tier test project before each fresh build, or provide a Pro test account.
2. **R2 bucket for previews.** Locally the sites bucket falls back to `seltra-routes`, which production also uses. Previews are isolated by the `previews/` prefix, but a dedicated `R2_BUCKET_PREVIEWS` is cleaner.
3. **Payments:**
   - Push the 8 app patches (needs write access to Seltra-Cloud, or Core's GitHub App), then republish.
   - Set a business email for Moolre.
   - In production, set `PAYMENT_PROVIDER=moolre`, `SELTRA_BASE_URL` and `MOOLRE_WEBHOOK_SECRET` (owner-run, Render).
4. **Two UI directions in Plan, and the structured hand-off:** the proposal is in `docs/PRODUCT/PLAN_DIRECTIONS_AND_HANDOFF_PROPOSAL.md`. Three decisions are needed before building.
5. **Deploy:** none of this is live until it is pushed and Core, Backend and frontend are deployed (owner-run, per existing practice).
