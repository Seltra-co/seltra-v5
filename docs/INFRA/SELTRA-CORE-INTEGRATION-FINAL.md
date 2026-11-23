# Seltra v5 â€” Full Merge: `core` into `seltra-web` (final plan)

**Supersedes** the Codex report. **Goal:** one product. One login (the frontend/backend one), one merchant account/workspace model (Nest `User` â†’ `Tenant`), one business-logic layer (Nest), and the v5 core AI/build/preview engine running inside that product â€” nothing from core's own auth, admin login, renderer app or workspace model left running beside it, and no feature dropped without being listed in Â§9.
**Reviewed:** 2026-10-25 against the current worktree. This is an implementation target, not a completion certificate. The integration is **in progress and not production-ready**; current implementation and validation evidence are recorded in Â§15. Items marked **VERIFY** remain unverified until an explicit test or source reference is recorded.

---

## 0. What "merged" means (decisions)

| # | Decision |
|---|---|
| M1 | **Identity = Seltra's.** Merchants sign in only through the existing frontend (Neon session + Nest `User`). Core's `GATEWAY_ADMIN_EMAIL/PASSWORD`, `/login`, `login_page.ts`, `"dev-admin"` user and its own cookie login are **deleted**. |
| M2 | **Workspace = Tenant.** One core workspace per Seltra `Tenant` (the merchant's store/workspace). Core `Workspace.id` = `Tenant.id`; core `User.id` = Seltra `User.id`. |
| M3 | **Business logic stays in Nest and is the only source of truth**: products, categories, orders, customers, payments/Moolre/Paystack, ledger/disbursements, invoices, shipping, marketing, plans/credits, notifications. Core's agent and generated apps reach it only through scoped Nest APIs (Â§5). Core never gets DB URLs or payment keys. |
| M4 | **Core's AI/build/preview engine runs unchanged** (chat, planâ†’build, tools, repair, versions, preview). We change only what sits around it: auth, workspace routing, usage/credits, commerce tools, preview domain/frames, storage path. |
| M5 | **Core's own React renderer is retired**, replaced by a Seltra-native builder UI in `frontend` that talks to the gateway over core's existing RPC/event protocol. Every core UI feature is either ported or explicitly dropped (Â§9). |
| M6 | **v4 AI is retired** (Â§8) after its non-AI parts are moved out. v5 core becomes the only AI. |
| M7 | `core/` lives at `seltra-web/core/` as its **own Render service** (Node, native modules, dev servers â€” cannot run on Vercel or inside Nest). It is merged at product, auth, data and UI level, not by importing source into Next/Nest (React 19/Electron vs React 18/Nest 10 would break both). |

---

## 1. Target system

```
Browser (app.seltra.co, Vercel Next 16)
   â”‚  Supabase session â†’ Bearer
   â”œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â–º Nest API  (api.seltra.co)  â”€â”€ Postgres (Seltra DB: User, Tenant, Product, Orderâ€¦)
   â”‚                  â–²   â–²
   â”‚  short-lived     â”‚   â”‚ service-auth (CORE_SERVICE_SECRET)
   â”‚  core token      â”‚   â”‚  â€¢ introspect/entitlement   â€¢ commerce tool API   â€¢ usage report
   â–¼                  â”‚   â”‚
Core gateway (build.seltra.co, Render #2, persistent disk)
   â”œâ”€ WorkspaceSupervisor â”€â–º runtime per Tenant (own data dir + SQLite + ports)
   â”œâ”€ model proxy (Cloudflare Workers AI; keys only here)
   â””â”€ preview proxy â”€â”€â”€â”€â”€â”€â”€â”€â”€â–º *.seltra-preview.app  (separate registrable domain)
```

Hosts: `app.seltra.co`, `api.seltra.co`, and the builder gateway should share the registrable domain (`seltra.co`). Your current plan is gateway at `commerce.seltra.co` with previews on its subdomains (same registrable domain). That works for first deployment, and the merge doesn't need Seltra cookies on previews anyway (API auth is Bearer, not cookie). Target state: move previews to a separate registrable domain (`PREVIEW_BASE_DOMAIN`, wildcard DNS + TLS) so generated code can never read `*.seltra.co` cookies. Use `commerce.seltra.co` wherever this doc says `build.seltra.co`.

Repo:
```
seltra-web/
â”œâ”€ frontend/  app/(dashboard)/builder/**  lib/core/**  context/WorkspaceContext.tsx
â”œâ”€ backend/   src/builder/** src/core-internal/** src/events/**  (v4 ai/ + agent/ removed)
â””â”€ core/      server/ (gateway)  src/web/runtime_main.ts  src/seltra/** (commerce tools)  scaffold/
```
`.gitignore`: `core/node_modules`, `core/.web-dev`, `core/out`, `**/.env*` (except `.env.example`).

---

## 2. Authentication & workspace merge (the central change)

### 2.1 Flow (no second login anywhere)
1. Merchant is signed in on the frontend (existing Supabase/Nest session). Frontend holds the Seltra access token.
2. Entering the builder: frontend calls `POST /api/v5/builder/session` with that Bearer and `{tenantId}` (current store from `StoreContext`).
3. Nest uses the **existing** `resolveUserIdFromAuthorization` (Supabase first, Nest JWT fallback), loads the user, verifies `Tenant.ownerId === userId` (or a future membership), checks plan/credits (`common/plan-limits.ts`, `aiCreditsUsed`), and returns `{ coreToken, expiresIn, workspaceId: tenant.id, plan, limits }`.
   `coreToken` = HS256 JWT signed with `CORE_TOKEN_SECRET`: `iss=seltra-api aud=seltra-core sub=userId workspaceId=tenantId plan expâ‰¤10min jti`.
4. Frontend `CoreClient` sends `Authorization: Bearer <coreToken>` on every RPC and opens the event socket with a one-time ticket (browsers can't set WS headers): `POST /api/v5/builder/ws-ticket` â†’ 30s single-use ticket â†’ `wss://build.seltra.co/api/events?ticket=â€¦`.
5. `CoreClient` refreshes `coreToken` before expiry using the live Seltra session; if the Seltra session ends/revoked, the next refresh fails and the builder signs out with it. Logout in the frontend = logout everywhere.

### 2.2 Gateway changes (`core/server/src/main.ts`, `config.ts`, `login_page.ts`)
- **Delete:** `GET /login`, `POST /api/auth/login`, `renderLoginPage`, `failedLogins`, `GATEWAY_ADMIN_EMAIL`, `GATEWAY_ADMIN_PASSWORD`, the `"dev-admin"` bootstrap (`getOrCreateWorkspace("dev-admin"â€¦)` at ~l.364), and static serving of the core renderer.
- **Rewrite `authenticate()`** (~l.519): replace cookie JWT with `Authorization: Bearer` verify (`jose`, HS256, `CORE_TOKEN_SECRET`, check `iss/aud/exp`, require `sub` + `workspaceId`). For `/api/events`, accept `?ticket=` verified against Nest (`POST /api/v5/internal/core/ws-ticket/redeem`, service-auth) or an in-memory single-use map if Nest signs the ticket with the same secret.
- **Revocation:** cache results â‰¤60s; on cache miss call Nest `GET /api/v5/internal/core/entitlement/:tenantId` (service-auth) so a suspended/over-quota merchant is cut off quickly.
- **CORS** (`checkOrigin`, ~l.540): keep the origin allow-list (`GATEWAY_ALLOWED_ORIGINS=https://app.seltra.co`), add `Access-Control-Allow-Origin/Headers(Authorization,x-runtime-session,content-type)/Methods` + preflight handling for that origin. No cookies needed for API calls.
- `sessionOwners` stays (`x-runtime-session` â†’ userId) so one user can't drive another's runtime session â€” now keyed by real Seltra user ids.
- **Preview cookie auth stays separate** (host-only cookie on the preview domain, `preview_session` JWT) â€” it is not a login; apply `PATCH.md` (TTL/sliding session) so previews don't die at 5 minutes.
- Remove `core/server`'s `User`/`Workspace` creation paths; `getOrCreateWorkspace` becomes `ensureWorkspace(tenantId, userId)` (idempotent, called on first token use).

### 2.3 Workspace isolation (required for multi-merchant; do not skip)
Today one runtime = one workspace (`GATEWAY_WORKSPACE_ID`, single `/workspace` + one SQLite). For many merchants:
- Add **`WorkspaceSupervisor`** in the gateway: map `workspaceId â†’ runtime child` (lazy spawn on first request, idle shutdown, max-concurrent cap, restart on crash, backoff). Each runtime gets its own `DATA_ROOT=/var/data/ws/<tenantId>` (apps, SQLite, temp, logs), own loopback port and own `RUNTIME_RPC_SECRET`. **VERIFY** exactly which env/path settings the runtime reads (`core/src/paths/`, `scripts/web/dev.mjs`, `src/web/workspace_path.ts`) â€” make them all derive from the workspace root; `workspace_path.ts` + `rpc_path_guard.ts` already enforce path guards, keep them.
- `/api/rpc/:channel` and preview routing resolve the runtime from the **token's** `workspaceId`, never from request input.
- **ID gotchas:** gateway regex `GATEWAY_WORKSPACE_ID ^[a-z0-9-]{1,32}$` and preview hostnames (`shared/preview_hostname.ts`, DNS labels â‰¤63 chars) cannot take a 36-char UUID + app id unchanged. Add `Tenant.coreWorkspaceKey` (short, lowercase, 12 chars, generated once) and use that for core paths/hostnames; `workspaceId` claim carries `tenantId`, core maps to the key.
- Hard per-workspace limits before opening to all merchants: concurrent runs, install/build timeouts, disk quota, child-process cap, output size (core's own docs list these as missing). Until the limits exist, cap active workspaces per instance and gate access by plan.

### 2.4 Data mapping
| Seltra (Nest/Prisma) | Core | Rule |
|---|---|---|
| `User.id` | core user id | same value |
| `Tenant.id` | `Workspace.id` | same value; `Tenant.coreWorkspaceKey` for paths/hosts |
| `User.plan`, `Tenant.aiCreditsUsed/WindowStart` | gateway budgets | Nest decides; gateway enforces from entitlement |
| core `UsageEvent` | Nest usage ledger | gateway POSTs each model/usage event to Nest; Nest increments credits |
| core `Publication` | `TenantApp` (new, Nest) | Nest records resulting URL |
| core Prisma control store | stays a **separate DB/schema** | never merged table-wise; `User` table there becomes a thin cache or is dropped |

New Prisma model (Nest):
```prisma
model TenantApp {
  id              String   @id @default(uuid())
  tenantId        String
  tenant          Tenant   @relation(fields: [tenantId], references: [id])
  coreAppId       Int
  name            String
  status          String   @default("draft")   // draft | building | live | failed
  previewUrl      String?
  publishedUrl    String?
  lastCommitSha   String?
  version         Int      @default(0)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@unique([tenantId, coreAppId])
  @@index([tenantId])
}
```
Add `coreWorkspaceKey String? @unique` to `Tenant`. Migration with backup first.

---

## 3. Business logic â†” core (so generated stores really work)

This is what makes the merge more than an embed. Two directions:

### 3.1 Agent â†’ Nest (the builder AI can read/act on the merchant's real business)
Add `core/src/seltra/tools/` registered into core's local-agent tool set (**VERIFY** registration point: `core/src/pro/main/ipc/handlers/local_agent/tool_definitions` and `agent_tool_handlers.ts`; the tool test `tool_definitions.test.ts` shows the shape; MCP tooling (`get_mcp_tool_schema.ts`) is the fallback â€” expose Nest as an MCP server if direct registration is awkward). Tools call Nest with the user's **core token â†’ exchanged server-side** (gateway adds a service header + `workspaceId`; Nest re-authorizes against the tenant):

`seltra_get_store` Â· `seltra_update_store_settings` (fulfillment, delivery tiers, contact, brand) Â· `seltra_list/create/update/delete_product` (+categories, variants, images via existing Cloudinary service) Â· `seltra_list_orders` / `seltra_update_order_status` Â· `seltra_list_customers` Â· `seltra_create_invoice` Â· `seltra_get_payment_status` (read-only, **no secrets**) Â· `seltra_get_shipping_zones` Â· `seltra_send_marketing_message` (with approval) Â· `seltra_get_credits`.
Mutating tools use core's existing approval flow (like the local-agent "pending action" pattern) â€” this replaces v4's `AgentPendingAction`.

### 3.2 Generated app â†’ Nest (the storefront runs on real commerce data)
- Publish an authenticated **Storefront API** from Nest: `GET /api/v5/storefront/:slug/{store,products,categories,shipping}`, `POST /api/v5/storefront/:slug/orders`, `POST â€¦/checkout` (Moolre/Paystack handled server-side in Nest), `GET â€¦/orders/:id`. Public read endpoints are tenant-scoped by slug; writes are rate-limited and validated (order totals recomputed server-side â€” never trust client prices).
- Ship a tiny **`@seltra/commerce`** client in `core/scaffold/` (typed fetch wrapper + env `NEXT_PUBLIC_SELTRA_API`, `SELTRA_STORE_SLUG`) and update the scaffold prompts/rules (`core/rules`, `src/prompts`) so every generated store uses it for catalogue, cart/checkout, orders â€” not mock data, not its own DB for commerce.
- Payments/ledger/disbursements/invoices/notifications/orders pipeline remain exactly as in Nest; `AgentEventsService` (moved to `events/`, Â§8) keeps firing on order/payment events.

### 3.3 Usage, credits, plans
Gateway model proxy â†’ before call: entitlement check (cached) â†’ after call: `POST /api/v5/internal/core/usage {tenantId, userId, role, model, tokens, cached, ok, runId}` â†’ Nest updates `aiCreditsUsed`, applies `plan-limits.ts`, exposes credits to the dashboard (replaces v4 `GET /seltra/agent/agent/:storeId/credits`). Over-limit = gateway returns a typed `CREDITS_EXHAUSTED` error the UI renders.

---

## 4. Nest additions

```
backend/src/builder/       builder.module.ts  builder.controller.ts  builder.service.ts
  POST /builder/session            (Bearer-guarded) â†’ coreToken
  POST /builder/ws-ticket          (Bearer-guarded)
  GET  /builder/apps               list TenantApp for tenant
  POST /builder/apps/sync          core â†’ Nest app/state upsert (service-auth)
backend/src/core-internal/ core-internal.module.ts  core-service.guard.ts
  GET  /api/v5/internal/core/entitlement/:tenantId
  POST /api/v5/internal/core/usage
  POST /api/v5/internal/core/ws-ticket/redeem   (if not self-contained)
  + commerce tool endpoints that need service-auth (or reuse existing controllers with a guard that accepts service+tenant)
backend/src/storefront/    public storefront API (Â§3.2)
backend/src/events/        EventsService (moved from agent/agent-events.service.ts)
```
`core-service.guard.ts`: constant-time compare of `x-core-service-secret` (`CORE_SERVICE_SECRET`) + IP/host allow-list if available. Follow the pattern already in `internal-ops`. All new DTOs validated with `class-validator`; Swagger decorators like the rest of the API.

---

## 5. Frontend merge

### 5.1 Shell & auth
- Builder lives at `app/(dashboard)/builder/[tenantSlug]/**` inside the existing dashboard layout, so it inherits the current auth guard, theme, nav, store switcher, plan banners and toasts. **No separate sign-in screen, no core login iframe.**
- `context/WorkspaceContext.tsx`: current tenant + `coreToken` lifecycle (mint, refresh, drop on logout).
- `lib/core/`: `client.ts` (`invoke`, headers, error mapping), `events.ts` (WS with ticket, reconnect with cursor/backoff, banner state), `channels.ts` (generated from `core/src/ipc/preload/channels.ts` by `scripts/gen-core-channels.mjs`), `types.ts` (generated from `core/src/ipc/contracts/*`), `preview.ts` (`PreviewAdapter`), `machines.ts` (typed `distributed-machine:subscribe/dispatch` for `chat_stream`, `app_run`, `version_preview`, `plan_handoff`, `image_generation`).
- Protocol reference: `core/src/web/client/install_bridge.ts` (envelope unwrap, errors, session id). Do not import core source into Next.
- Next route handler `app/api/v5/[...path]` already proxies Nest â€” builder session calls go through it unchanged; core calls go **directly** to `build.seltra.co` (streaming/WS can't ride Vercel functions).

### 5.2 Wire existing flows to the new builder
- Dashboard "chat with AI" and onboarding "describe your business" â†’ create/open a `TenantApp`, then `/builder/...` (replaces `/api/v5/seltra/agent/{build,message,stream}` calls in `dashboard/page.tsx` ~l.1131/1173 and `onboarding/page.tsx`).
- Dashboard commerce screens (products, orders, payments, invoices, marketing) are **unchanged** â€” they are the same business logic the agent and generated store use, so edits made by the AI show up there and vice versa.
- `store/[slug]` public route: when the tenant has a published `TenantApp`, route/redirect to `publishedUrl` (or reverse-proxy); otherwise keep current v4 rendering until Â§8 step 8, then show "coming soon" fallback.
- Split `dashboard/page.tsx` (4.7k lines) while removing the v4 chat code â€” don't edit in place blindly.

### 5.3 Preview panel (screenshot toolbar)
Native Seltra component using `PreviewAdapter`: URL bar + history, reload, device presets (resize container), open-in-browser, expand, element select, annotate/edit, console + error banner (port `PreviewErrorBanner`, `Console*`, `AnnotatorToolbar`, `PreviewLoadingScreen`). Preview URL comes from core run state (already tokenised/rewritten by `src/web/preview_urls.ts`). `postMessage` handlers check `event.origin` + schema + run id. iframe `sandbox` per core (**VERIFY** `PreviewIframe.tsx`).

---

## 6. Core changes (complete list)

1. **Auth/workspace:** Â§2.2â€“2.3.
2. **Preview:** apply `PATCH.md` (TTL env `PREVIEW_TOKEN_TTL`, `PREVIEW_SESSION_TTL_SECONDS`, sliding session, 401 path without `X-Frame-Options: SAMEORIGIN`). Set preview `frame-ancestors` to include `https://app.seltra.co` (`main.ts` ~l.99/432/508). Preview cookie `SameSite`: embedded in a cross-site parent â†’ needs `SameSite=None; Secure` (parent `app.seltra.co`, preview on another registrable domain). **VERIFY** this; `PATCH.md` assumed same-site `seltra.co`.
3. **Persistence:** all runtime/user/apps/temp/logs under `/var/data` (Render disk). Source checkpoints committed before "success"; plan for single-disk = single instance until storage is externalised.
4. **Commerce tools + scaffold SDK:** Â§3.
5. **Usage reporting & entitlement:** Â§3.3. Keep core's own `UsageEvent` for audit.
6. **Branding/naming:** remove `DYAD_*` leftovers and Dyad hosts (`docs/web-port/DEFERRED_DYAD_HOSTS.md`) that point to third-party services; set `template_branding` to Seltra.
7. **Not served any more:** core's React web renderer (`build:web`, `vite.web.config.mts` output, `WebConnectionBanner` etc.). Keep the source until parity (Â§9) is signed off, then delete. Keep Electron/desktop code out of the Render build.
8. **Disable what the merge replaces:** GitHub/Neon/Supabase/Vercel connection flows stay disabled (`channel_policy.ts` already denies `github_ops`); publishing is re-implemented via Â§7.

---

## 7. Publish & domains
Core's publish flow (GitHub â†’ Vercel; `Publication` model) is flagged incomplete in `docs/web-port/BLOCKERS.md`. Merge decision: **Publish = build + deploy the generated app, then Nest stores `TenantApp.publishedUrl` and sets `Tenant.storeUrl`**. Implement via core's Vercel publish with a Seltra-owned token (stored only in core's secret scope, scoped per project) â€” or, if that stays blocked, serve built output from a Seltra static host. Custom domains / `slug.seltra.store` mapped in Nest. Gate production launch on a passing publish E2E.

---

## 8. Retiring v4 AI (build must be green after every step)

Dependencies found: `store.service/store.controller/store-image.service/tenant.service` import `../ai`; `orders, invoices, payment, marketing` import `agent/agent-events.service`; tests `agent-policy-inference`, `design.agent`, `hero-nav-builder.agent`.

1. Flag `BUILDER_V5` (frontend + backend). No deletion.
2. Move `AgentEventsService` â†’ `src/events/` (`EventsModule`), fix imports in `orders, invoices, payment, marketing`.
3. Move `ai/providers/cloudflare-images.ts` â†’ `src/media/` only if product-image generation stays; otherwise route image generation through core's `generate_image` tool and delete.
4. `store.service/tenant.service/store.controller`: remove blueprint/products/layout/hero/manifest/plan generation; store creation = create `Tenant` + `coreWorkspaceKey`; generation = builder.
5. `order-agent.service.ts`, `AgentPendingAction`, `StoreKnowledgeChunk`, `ManifestPatchLog`, `MerchantContext/Memory` â€” **review each**: operational notifications (order alerts) stay as non-AI; AI-driven behaviours move to core tools (Â§3.1). Do not delete order-processing logic by name match.
6. Frontend: swap entry points (Â§5.2); delete `/seltra/agent/*` fetch code last.
7. Delete `backend/src/agent/{agent.controller,agent.service}.ts`, `backend/src/ai/**`, obsolete tests; prune `package.json`; Prisma migration dropping unused tables **after a DB backup**.
   - **Completed (2026-10-23):** `MerchantApplication.notionPageId` was already absent from the Neon database; its removal is recorded as applied in Prisma migration history.
8. Remove the old `store/[slug]` v4 renderer path once every live tenant has a `TenantApp` (migrate or re-generate existing stores â€” see Â§10).

Per step: `cd backend && npx nest build && npx jest --runInBand`; `cd frontend && npx tsc --noEmit && npx next build`.

---

## 9. Core UI parity matrix (nothing silently dropped)

| Core feature (renderer) | Disposition |
|---|---|
| Chat (build/plan/ask), streaming, todos, attachments, mentions | **Port** (`chat_stream`, `plan_handoff`) |
| Plan panel, questionnaire, planâ†’build handoff | **Port** |
| Apps list / create / rename / delete | **Port**, backed by `TenantApp` |
| File tree, code view, diff/file editor, code review | **Port** |
| Preview panel, toolbar, device modes, annotator, console, problems, error banner | **Port** (Â§5.3) |
| Versions / undo / restore | **Port** (`version_preview`) |
| Configure panel (env vars, app settings) | **Port**, with Seltra secret scoping |
| Publish panel | **Port** â†’ Â§7 |
| Image generation | **Port** (`image_generation`) |
| Figma import (`/api/figma/import`) | **Port** (optional flag) |
| Model/AI settings | **Replace**: managed by Seltra plans; hide provider keys |
| Themes/appearance | **Replace** by Seltra design system |
| Onboarding / login / account / usage | **Replace** by Seltra auth, dashboard billing/credits |
| GitHub / Neon / Supabase / Vercel connection UI | **Drop** (replaced by Nest commerce data + Â§7); channels stay denied |
| Terminal, recording/e2e recorder, MCP settings, local models (Ollama/LM Studio) | **Drop for v1** (channels already denied/stubbed in web) |
| Desktop-only (Electron menus, deep links, auto-update) | **Drop** |

Sign-off rule: each "Port" row needs a working screen + test before core's renderer source is deleted.

---

## 10. Existing merchants & data migration
- Backfill `Tenant.coreWorkspaceKey` for all tenants.
- Existing stores (v4 `storefrontCode`, `heroSource`, `manifest`) keep rendering via the legacy path until re-generated. Provide a one-click "Rebuild with v5" that seeds a core app from `Tenant.canonical`, products and brand data (DNA/brandVoice) through the builder. Do not auto-migrate without merchant consent.
- Keep `Product/Order/Customer/Ledger/Invoice` data untouched â€” unchanged schema, same IDs.

---

## 11. Config

**Core (Render):** `GATEWAY_HOST=0.0.0.0` `GATEWAY_PORT` `CORE_TOKEN_SECRET` `CORE_SERVICE_SECRET` `NEST_INTERNAL_URL` `GATEWAY_ALLOWED_ORIGINS=https://app.seltra.co` `GATEWAY_PUBLIC_HOSTS=build.seltra.co` `PREVIEW_BASE_DOMAIN` `PREVIEW_PUBLIC_SCHEME=https` `PREVIEW_TOKEN_TTL` `PREVIEW_SESSION_TTL_SECONDS` `RUNTIME_RPC_URL/SECRET` (per-workspace generated) `WORKSPACE_MODEL_TOKEN` `DATA_ROOT=/var/data` `MAX_ACTIVE_WORKSPACES` + Cloudflare AI vars. Remove: `GATEWAY_ADMIN_EMAIL/PASSWORD`, `GATEWAY_JWT_SECRET` (replaced), single `GATEWAY_WORKSPACE_ID`.
**Nest:** `CORE_TOKEN_SECRET` `CORE_SERVICE_SECRET` `CORE_PUBLIC_URL` `CORE_INTERNAL_URL`; CORS allow `app.seltra.co`.
**Vercel:** `NEXT_PUBLIC_CORE_URL=https://build.seltra.co`.
Three distinct secrets; never in `NEXT_PUBLIC_*`; rotate independently.

---

## 12. Execution order (one item at a time to Codex/Copilot)

1. Move `v5-core` â†’ `seltra-web/core`; run it standalone (baseline works exactly as before) - I have already done that manually. Move to 2.
2. Apply `PATCH.md` preview-session fix; verify preview > 5 min and frame embedding from a different origin.
3. Nest: `Tenant.coreWorkspaceKey`, `TenantApp`, `BuilderModule`, `CoreInternalModule`, entitlement/usage endpoints + tests.
4. Gateway: replace auth (Â§2.2), CORS, ticketed WS; delete login/admin. Tests: bad sig, wrong aud/iss, expired, replayed ticket, wrong workspace, other user's `x-runtime-session`.
5. Gateway: `WorkspaceSupervisor`, per-workspace data roots, ID/hostname mapping, limits. Test two tenants cannot see each other's apps/previews/files.
6. Frontend: `WorkspaceContext`, `lib/core`, channel generation, `/builder` **vertical slice**: sign in with the normal login â†’ open builder â†’ send a chat â†’ stream renders â†’ app created â†’ preview shows.
7. Commerce tools + Storefront API + `@seltra/commerce` scaffold SDK; end-to-end: "add 3 products and a checkout" actually creates products/orders in Nest and the generated store displays them.
8. Usage/credits end-to-end and plan limits.
9. Port remaining screens per Â§9 (chat/plan â†’ files/versions â†’ preview/annotate â†’ configure/publish/images).
10. Publish flow (Â§7).
11. v4 retirement (Â§8) and existing-merchant migration (Â§10).
12. Persistent disk, preview domain, deploy, load/isolation test, staged rollout (internal â†’ allow-list â†’ all).

## 13. Acceptance gates
- One login: no screen, endpoint or env var for core credentials exists; logging out of the frontend ends builder/WS access within the token TTL.
- Isolation: tenant A cannot read/write/preview tenant B's files, apps, sessions, usage or credits.
- Business logic: AI-created products/orders/settings appear in the existing dashboard; storefront orders/payments flow through Nest, ledger/invoices/notifications fire.
- Credits: usage from the builder decrements the same credits shown in the dashboard; over-limit blocks with a clear message.
- Preview: survives reload and â‰¥8h; embeds in `app.seltra.co`; no Seltra cookies/tokens ever reach preview origins.
- Durability: redeploy/restart loses no app, chat or version.
- Parity: every Â§9 "Port" row works; backend/frontend builds and tests green at each step.

## 14. Risks that remain (from core's own docs, still true after the merge)
Full Planâ†’Build disconnect/reconnect E2E, preview readiness after installs, publish flow, durable job queue, hard resource isolation for untrusted generated code. 

## 15. Implementation status and verification (2026-10-25)

This section records the actual state in the repository. A planned feature is not complete just because Core supports it in its native renderer. â€œPassâ€ below is limited to the named test boundary.

| Area | Current state | Evidence / remaining work |
|---|---|---|
| Existing Seltra identity â†’ Core session | **Implemented; needs live environment E2E** | Nest mints tenant-bound short-lived Core tokens and one-time websocket tickets. Gateway identity test passes against a local Nest stand-in; verify Supabase/Nest auth, revocation and tenant ownership against a provisioned test DB. |
| Staging account and workspace | **Account signed in; one Core runtime app exists** | The staging DB has the test account and an active tenant with a Core workspace key. `SELTRA-2949-3912` is the merchant login ID. The submitted prompt created a Core app in the runtime, but the dashboard rejected the returned record because Seltra did not unwrap Core's IPC response envelope. The frontend now unwraps it and recovers the runtime app list when the Nest app list is stale; browser retry is pending. |
| Runtime isolation and Core credential boundary | **Partial** | WorkspaceSupervisor assigns tenant-specific roots, RPC secrets, model tokens and store slug. Generated-app process env is filtered. No enforced per-workspace disk/CPU/process/install quotas or adversarial two-tenant isolation test yet. |
| Composer â†’ Core prompt â†’ generated app files | **Core runtime prompt-to-app smoke passes; hosted browser flow remains unverified** | The integrated checkout's `node scripts/web/smoke-rpc.mjs` streams 13 chat events, writes a generated file, creates two Git commits, verifies the Seltra models, and confirms restart persistence. This validates the isolated Core runtime, not the hosted Nest/model/preview path. |
| Dashboard Core composer and preview | **Partial; UI/event wiring implemented, live confirmation pending** | The dashboard now unwraps Core RPC results, reuses runtime apps, parses Core `think` and `dyad-*` message blocks into activity cards, hides raw internal reasoning, and listens for Core questionnaire/todo events. It hydrates pending questionnaires after reconnect and submits answers through `user-input:respond`; the questionnaire has a stepper, option selection, custom text, progress, dismiss and submit states. Typecheck passes. Confirm the open staging session displays the structured card and todo updates correctly.
| Core websocket event decoding | **Fixed in adapter; browser verification pending** | Coreâ€™s gateway preserves runtime text/binary frame type (`core/server/src/main.ts`); Coreâ€™s browser bridge decodes string, `Blob`, and `ArrayBuffer` (`core/src/web/client/install_bridge.ts`). Seltra previously coerced every event with `String(event.data)`, which turns a binary `Blob` into `"[object Blob]"`, then silently discarded the resulting JSON parse error. `frontend/lib/core/events.ts` now decodes all these frame types and surfaces malformed-frame errors. This explains why chat chunks and machine snapshots could be lost before reaching the dashboard; it does not prove the live browser flow until retested. |
| App list and editor parity | **Not implemented in Seltra UI** | Multi-app list/create/rename/delete, file tree, code view/editor, diff, code review, versions/undo/restore are still required. Core renderer is not served as a substitute. |
| Preview parity | **Partial** | The builder preview renders only the Core app iframe (the legacy `StorefrontPreview` fallback was removed), with desktop/tablet/phone widths, reload, open-preview, durable app reattachment, Core screenshot capture plus drawing annotation attached to chat, and a console/error drawer. Preview `postMessage` events are checked against both iframe source and origin. Core toolbar URL/history navigation, element selection/visual editing, Problems panel, production preview-lifetime tests, and browser verification remain. |
| Configure, publish, and Figma | **Partial / not production-ready** | Configure and publish panels are not ported and publish is not implemented. The dashboard Figma action now calls Core's authenticated import endpoint and appends the bounded reference to the composer; requires `FIGMA_ACCESS_TOKEN` on the gateway and has not been browser-tested. |
| Commerce tools and generated storefront | **Partial / incomplete** | Public storefront endpoints/client have begun, but Core agent tools that operate on merchant products/orders/settings and an end-to-end generated checkout tied to Nest commerce are not complete. |
| Usage, credits and billing | **Partial** | Core usage reporting and dashboard credit lookup are wired. Verify atomic concurrent credit enforcement, ledger accuracy, plan-specific limits and over-quota UI against a test database. |
| v4 AI retirement | **Not complete** | The dashboardâ€™s primary composer submits to Core, but legacy v4 AI/build handlers and backend modules remain. They are not evidence of a completed retirement and must be separated from retained commerce/event logic before removal. |
| Production deployment and operations | **Not verified** | No production deploy, domain/DNS/TLS, persistent-disk restore, load test, staged rollout, publish E2E or production secret audit has been run. |

### Local verification run for this review

- Backend Nest build: **pass** (`node node_modules/@nestjs/cli/bin/nest.js build`).
- Backend Jest: **pass, 64/64** (run in the preceding integration verification).
- Frontend production build: **pass** (`npm run build`; Next 16.2.7, all routes generated).
- Core web unit/security suite: **pass, 8 files / 34 tests** in the preceding integration verification. A later aggregate invocation had a transient gateway-start timeout; the standalone gateway identity test then passed.
- Core gateway identity test: **pass** (`node scripts/web/test-gateway.mjs`): Seltra bearer identity, tenant mapping, CORS and retired login endpoints.
- Core runtime generation/restart smoke: **pass** (`node scripts/web/smoke-rpc.mjs`): 13 chat response events, generated file, two Git commits, four Seltra models and restart persistence.
- Current frontend type check: **pass** (`tsc --noEmit`).
- Core prompt/streaming harness: **pass, 3 files / 8 tests** (`chat_flow_harness.smoke`, `hybrid_chat_harness.smoke.integration`, `streaming_renderer.integration`), including streamed assistant messages, tool/file writes, Git commits, repeat turns, and invocation correlation. The fake-server lockfile dependencies were installed for these checks.
- Core renderer production bundle: **pass** (`npm run build:web`; Vite transformed 5,357 modules and built `dist-web` in 4m15s). Vite emitted CSS syntax warnings for generated test selectors and warned that the main renderer and editor worker chunks exceed 500 kB.
- Core fake-model prompt-to-file smoke: **pass in the integrated checkout**; runtime RPC, streaming, file generation, commits, model seeding, and restart persistence all verified. Hosted browser-to-live-preview with real Nest/model credentials remains unverified.
- Staging prompt attempts: **Core app and stream now work; workflow UI had raw markup**. The screenshots expose internal `<think>` text and raw `<dyad-status>` content, while the questionnaire and todo event state were not wired to the dashboard. The frontend now renders activity/status cards, hides raw reasoning, hydrates/submits Core questionnaires, and renders todo updates. This is typechecked; live interaction and visual browser verification remain.
- Core renderer production bundle: **pass** (`npm run build:web`; Vite transformed 5,357 modules and built `dist-web` in 4m15s). Vite emitted CSS syntax warnings for generated test selectors and warned that the main renderer and editor worker chunks exceed 500 kB.
- Core standalone browser E2E: **failed before login**. `e2e-web/auth.spec.ts` expected the Core renderer login route, but `e2e-web/start.mjs` starts the runtime and API gateway only; the gateway returned `NOT_FOUND` at `/`. The E2E launcher must serve the renderer as well before its prompt-to-preview assertions are meaningful. The userâ€™s running Seltra services are separate: local frontend `/` and `/dashboard` returned 200, backend is listening on 3001, and Core `/healthz` returned 200 on 8080.
- Core web integration suite: **pass, 8 files / 34 tests**, plus gateway integration checks for auth, preview handoff, WebSocket proxy/frame preservation, app-run URL rewriting, and provider errors (`npm run web:test`). An earlier parallel run had one 20-second network-guard timeout; that test passed in isolation and the full rerun.
- Current frontend production build attempt: **not verified**. Next 16.2.7 remained at â€œCreating an optimized production buildâ€ without further output and was stopped; the frontend TypeScript check passes. The earlier successful build predates the latest adapter change.
- Current Core gateway type check: **pass** (`tsc -p server/tsconfig.json --noEmit`).
- Browser-to-app end-to-end with real Nest/Postgres, production model credentials, preview readiness and publish: **not run**.
- The supplied browser screenshots are failure reports, not passing E2E evidence. They show the runtime startup/building placeholders and then the invalid app/chat record toast. The IPC envelope mismatch has been fixed in the frontend client. Core's app sync gateway fix is built but the running gateway still needs a restart; the latest prompt retry must establish whether streaming, questionnaire/todos and preview now work.
 
### Follow-up audit — 2026-10-26

- The first-turn dashboard prompt instructed Core to call `update_todos` before implementation. That conflicts with Core's initial app blueprint gate, which requires questionnaire completion and blueprint approval first; the observed “App blueprint must be created and approved” tool error is consistent with this ordering defect. The initial build prompt now asks for `planning_questionnaire` first and defers todos to the post-approval implementation turn.
- The runtime RPC default is 120 seconds. Blueprint approval can apply a template and restart the app with dependency installation, so `restart-app` now has a 15-minute channel timeout to avoid failing the UI request while that lifecycle operation is still progressing.
- The empty-stream status now identifies build-questionnaire preparation and shows elapsed wait time after 20 seconds. Questionnaire, todo, blueprint, generated-asset cards and preview error feedback are implemented in the Seltra dashboard; live browser confirmation remains outstanding.
- These fixes do not establish the reported ~3-minute model-to-question delay as solved, and they do not resolve the separate isolated-runtime startup timeout. Capture timestamped browser/network and gateway/runtime logs on a fresh run to separate cold workspace startup, model first-token latency, questionnaire tool invocation, and template install time. The full production release gates below remain open; this integration is not production-ready yet.

### Follow-up audit — 2026-10-26 (standalone Core comparison)

- The standalone Core run confirms its native Plan → questionnaire → answers → blueprint/assets → approval → todos → preview flow works. It also reproduces the questionnaire failure: the model emitted five options for a checkbox question while the tool schema allows at most three. The tool contract now explicitly caps questions at three options and documents this limit so generated questions match validation.
- The Seltra workbench previously inserted the user message only after runtime startup, app/chat resolution, and conversation persistence. During that setup the user saw a blank workspace even though the request had been submitted. The dashboard now inserts the prompt and an assistant progress row immediately after local validation, before waiting for Core; a later setup failure leaves the user prompt visible with a surfaced error.
- Chat-stream dispatch and `restart-app` RPC calls now use a 15-minute Core RPC deadline; other RPC calls retain the 120-second default. The gateway’s `/api/rpc` handler does not impose an additional request deadline. Preview HTTP/WebSocket proxying still has a 120-second timeout, so a slow preview server can independently produce a reconnect/504 even while the build RPC is healthy.
- Workbench attachment and mode menus now portal to the document body and follow their existing trigger buttons, keeping them visible outside the clipped composer. Existing plus/attachment controls and actions are preserved. Message cards and the chat pane use constrained widths and horizontal clipping with vertical scrolling, rather than forcing a horizontal message track.
- The first-question delay is not proven solved by the standalone comparison. The hosted dashboard waits for a `web:session` runtime connection before it can create/resolve the Core app and dispatch the model prompt. Runtime provisioning has a 60-second readiness deadline, but no timestamped hosted trace isolates its duration from model first-token and questionnaire-tool latency. The immediate prompt/progress row fixes blank feedback, not the underlying model latency.
- No new hosted end-to-end evidence has been collected for prompt-to-question timing, app preview recovery, tenant isolation under concurrent load, or production deployment. Keep the release status **not production-ready** until those gates and the existing publish/commerce and durable-runtime gates are closed.

### Follow-up verification — 2026-10-26

- Frontend production build: **pass** (`npm.cmd run build` in `seltra-web/frontend`; Next.js 16.2.7 compiled, typechecked, generated all static pages and routes). The first restricted run could not fetch Google-hosted Fraunces/Poppins fonts; rerunning with network access succeeded.
- Frontend TypeScript: **pass** (`tsc --noEmit`).
- Core main TypeScript: **pass** (`npm.cmd run ts:main` in `seltra-web/core`).
- Core gateway TypeScript: **pass** (`npm.cmd run typecheck` in `seltra-web/core/server`).
- Nest backend production build: **pass** (`npm.cmd run build` in `seltra-web/backend`; Prisma Client generation and Nest compilation completed).
- These are compilation/build checks, not hosted workflow verification. No tests were run in this follow-up. The first-question latency, tenant isolation, preview recovery/durability, publish/commerce flow, and deployment gates remain open; production readiness is **not established**.

### Remaining release gates

Do not mark this plan 100% or ship until every â€œPortâ€ row in Â§9 has a working Seltra screen and test; the Core tool/storefront flow has a commerce E2E; tenant isolation and resource ceilings are verified; publish and preview durability pass; v4 AI entry points are retired; and a staged deployment/load/restore check succeeds. The runtime smoke proves only the Core engine segment of the prompt-to-app path.

### Follow-up audit — 2026-10-29

- The integrated Core runtime smoke now passes in this checkout, including streamed output, generated files, commits, model seeding, and restart persistence.
- Cold workspace startup had little margin between the gateway's 60-second runtime readiness deadline and the dashboard's 70-second connection wait. The gateway now allows 120 seconds for runtime startup, the dashboard allows 150 seconds for the runtime event session, and spawn/early-exit failures are surfaced to gateway logs immediately.
- The smoke harness now allows 120 seconds for chat completion instead of failing after five seconds while the stream is still active; it also reports terminal runtime errors and early process exits.
- A local runtime log confirms that the per-workspace RPC listener started successfully. No real-model browser-to-preview E2E was run in this audit, so the first prompt-to-live-preview path remains an open release gate.
- The disposable dashboard browser flow could not be started: creating its temporary test tenant failed because the configured database was unreachable from this environment. This leaves real Nest/database/model/preview validation blocked.

### Follow-up implementation update — 2026-10-29 (evening)

This update supersedes earlier status statements in this file where they conflict. It records code and local validation only; it does not claim a production deployment or a completed hosted prompt-to-live-app E2E.

- **Neon connection resilience:** Prisma database URLs receive `connect_timeout=15` and `pool_timeout=30` defaults without overriding explicitly configured values. Queries retry Neon `P1001` connection failures at most twice with exponential backoff; unrelated errors are not retried. Five focused resilience tests pass. Runtime and migration URL examples now identify Neon pooled and direct endpoints respectively. The actual deployment's environment variables and Neon compute/network behavior still need operator verification.
- **Persistent Seltra sessions:** Session authority remains the Nest API and Neon-backed Prisma `User`, not Supabase Auth. A new `RefreshToken` model and migration store only SHA-256 token hashes. OTP verification and password reset issue an access token plus a 30-day HttpOnly refresh cookie; refresh rotates the opaque token; logout revokes it; resetting the password revokes existing refresh tokens. The browser retries an API request once after refreshing an expired access token. Refresh-cookie requests and `Set-Cookie` responses pass through the Next API proxy. The migration has **not** been applied to the target Neon database; run `prisma migrate deploy` before enabling this flow in a deployed backend.
- **Supabase auth removal from the web sign-in path:** Frontend session persistence/refresh and backend identity resolution now use the Nest/Neon JWT and refresh cookie. Supabase client imports, SDK dependencies, and Ops credential provisioning have been removed from the changed web auth paths. This does not imply Supabase integrations elsewhere in the Core product have been removed.
- **Recoverable dashboard workbench:** Recently viewed store cards open that project's workbench, restore the saved Core app/chat pointer when available, and offer a continuation action. The transcript scrolls within its own viewport; the preview remains in its own panel; the chat workbench shell and grid are constrained to the viewport instead of growing with streamed content. These changes have TypeScript validation, but need authenticated browser verification across reload, reconnect, and narrow/mobile viewports.
- **Core runtime startup and smoke:** Gateway runtime startup readiness is 120 seconds; the dashboard waits up to 150 seconds for its runtime session; smoke chat completion allows 120 seconds and reports early exits/runtime errors. These improve cold-start tolerance but do not establish that real-model latency, hosted preview readiness, or all planner/builder failures are solved.
- **Generated storefront observation:** The interrupted William Store build was not completed, and therefore is not evidence that a prompt reliably produces a finished live storefront. The reported generated preview error (`useCart must be used inside CartProvider`) and other generated-app/runtime failures require a fresh completed build and preview test after the integration path is verified.

#### Validation recorded for this update

- Frontend TypeScript check (`npx tsc --noEmit`): **pass**.
- Backend Nest compilation (`npx nest build`): **pass**.
- Prisma schema validation (`npx prisma validate`): **pass**.
- Prisma Client generation: **blocked by Windows `EPERM`** while renaming the query-engine DLL because it is locked by a running process. Stop the process holding the DLL and rerun `npx prisma generate`; compilation does not prove that the migration has been applied.
- Focused Prisma connection-resilience tests: **pass, 5/5**. These do not test refresh-token rotation or cookie behavior.
- `git diff --check`: **pass**.
- Target Neon migration, authenticated browser session renewal/logout, recent-project continuation, bounded workbench visual checks, real-model prompt-to-live-preview, generated storefront runtime, tenant-isolation/load, and production deployment: **not run / still open**.

#### Immediate next verification

1. Stop the backend process that holds Prisma's Windows query-engine DLL, then run `npx prisma generate` from `seltra-web/backend`.
2. Apply the refresh-token migration to the intended Neon database with `npx prisma migrate deploy`, then restart the backend and confirm it is using the intended Neon pooled/direct URLs.
3. With an authenticated browser, verify OTP login sets an HttpOnly cookie, an expired access token refreshes and rotates it, logout revokes it, and password reset invalidates prior sessions.
4. Open a recently viewed project after a reload; verify saved chat restoration, the continuation action, and a fixed-height workbench while a long response streams.
5. Run a fresh end-to-end build with the intended model and database credentials through completed planner/questionnaire/approval/build, and verify preview readiness and the generated app. Record timestamps and gateway/runtime logs for any remaining delay or failure.
