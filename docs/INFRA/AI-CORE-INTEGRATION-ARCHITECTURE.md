# Seltra v5 core integration architecture

**Purpose:** document the current `v5-core` system and recommend a low-risk path to use its AI and generated-app runtime from `seltra-web`, while keeping the Seltra web product UI and business backend authoritative.

**Assessment date:** 2026-10-22. This is a source-tree and design-document review, not a production security audit or proof that deployment settings match source.

## Executive recommendation

Keep `seltra-web/frontend` as the only customer-facing product UI and `seltra-web/backend` as the system of record for identity, tenants, stores, merchants, billing, and payments. Treat `v5-core` as a separately deployed AI/build/preview service behind a narrow, versioned API. Do not merge its full renderer or desktop application into the Next.js app, and do not make Vercel run generated projects or package installs.

For the first integration, have the Seltra backend authenticate/authorize each operation and call the core service using a short-lived service credential with explicit user, workspace, app, and entitlement claims. Stream generation status to the browser through the backend or a deliberately authenticated core stream. The core should own model orchestration, generated source/workspace execution, and preview lifecycle. Seltra should own customer and commerce data. Keep preview origins isolated from the Seltra application origin.

Extract the preview toolbar and interaction features as a renderer package only after their dependencies on the core's `window.electron` bridge, atoms, and preview RPC have been identified. Its UI can be restyled to Seltra's design system while a typed adapter talks to the core preview API. Preserve element selection, edit/annotate, viewport/device sizing, URL navigation, reload, open-in-browser, and preview lifecycle controls.

## Current repositories and deployment shape

```text
seltra-v5/                         # current workspace/repository
└── seltra-web/
    ├── frontend/                  # Next.js 16 / React 18, deployed to Vercel
    │   └── app/                   # dashboard, auth, store, marketing, API route groups
    └── backend/                   # NestJS 10 / Node, deployed to Render
        └── src/
            ├── ai/                # existing Seltra AI pipeline and agents
            ├── auth/, tenant/     # identity and tenant concerns
            ├── store/, orders/, payment/, invoices/, products/... # business domains
            └── db/                # Prisma and database integration

../backend/v5-core/                # separate checkout/repository
├── src/                           # shared renderer, app/core runtime and Electron code
├── server/                        # browser-runtime gateway/control plane (Node)
├── runtime/                       # runtime container scaffold and native modules
├── scripts/web/                   # browser runtime build/start/test tooling
├── shared/                        # shared protocol/types/utilities
├── scaffold/                      # generated app starter
├── worker/, workers/              # worker-related source
├── packages/                      # local packages
├── docs/web-port/                 # browser port runbook, production design and known blockers
└── e2e-web/, testing/             # browser and runtime validation
```

`seltra-web/frontend` does not use `src/` in this checkout; its Next routes live under `app/`, with additional UI code in feature folders. The Nest backend already contains a sizable AI implementation under `backend/src/ai` (planning, design, products, storefront code generation, validation, image sourcing, context/memory). This is an existing capability to map against core before routing traffic; do not accidentally run both stacks as competing builders.

## `v5-core` architecture and responsibilities

### Two different products in one source tree

The core is not just an AI library. It combines a desktop Electron app, a browser renderer, a headless compatibility runtime, a web gateway, and generated app execution. Its README describes the desktop Builder and a browser-based runtime. The `web-port/PRODUCTION-SYSTEM-DESIGN.md` describes the browser deployment as two Node child processes launched from one service:

1. **Gateway/control plane** (`server/src/main.ts`): serves the web renderer; handles workspace login/session, model gateway and budgets; proxies runtime RPC, preview HTTP and WebSocket traffic; and may persist control records through Prisma/Postgres or a file store.
2. **Headless runtime** (`src/web/runtime_main.ts`): starts existing core handlers with an Electron compatibility shim (`src/web/electron-shim`). It owns core app/chat state, generated-app files, package commands, Git and app dev servers. The browser calls the gateway through a renderer bridge (`src/web/client/install_bridge.ts`); the gateway calls the runtime over private loopback RPC (`src/web/rpc_server.ts`).

The gateway then routes preview traffic to generated-app development servers. Core's browser runtime has dedicated preview URL rewriting, path-guarding, token/cookie handling, RPC channel policy, and WebSocket forwarding. These are operational and security-sensitive seams, not interchangeable with a generic iframe URL.

### Important source areas

| Area | Main locations | Role and integration relevance |
|---|---|---|
| Renderer and routes | `src/pages/`, `src/components/`, `src/components/preview_panel/` | Existing Builder chat/workbench and preview UI. The preview panel is the likely source for the requested preview controls, but it is coupled to core state and bridge APIs. |
| AI and app-building orchestration | `src/ipc/`, `src/pro/`, `src/prompts/`, `src/plan_handoff/`, `src/app_wiring/`, `src/chat_stream/` | Handlers, services, tools, streaming, planning/build handoff, and generated app operations. Broad areas are Electron-shaped; lift capabilities behind service contracts rather than importing wholesale into Nest. |
| Desktop host | `src/main/`, `src/preload.ts`, `src/ipc/` | Electron main process, preload, native integrations, and IPC. This should not ship in the Vercel browser bundle. |
| Browser compatibility | `src/web/client/`, `src/web/electron-shim/`, `src/web/runtime_main.ts`, `src/web/rpc_server.ts` | Existing adaptation from renderer IPC to browser WebSocket/RPC and headless Node runtime. Valuable reference and potential server implementation, but not yet a clean product service API. |
| Gateway | `server/src/main.ts`, `server/src/control_store.ts`, `server/src/prisma_control_store.ts`, `server/src/resilience/` | Browser auth/session, model forwarding/budgeting, preview proxy, and control persistence. Avoid duplicating Seltra customer auth, entitlement or commerce records here. |
| Build/deploy scripts | `scripts/web/dev.mjs`, `scripts/web/build.mjs`, `scripts/web/build-gateway.mjs`, `scripts/build-runtime.mjs`, `vite.web.config.mts` | Build and start the renderer, gateway, and runtime. `render:build` compiles a multi-part service; `render:start` starts the browser runtime. This is not a Vercel deployment recipe. |
| Preview and URL protocol | `src/components/preview_panel/`, `src/web/preview_urls.ts`, `src/web/rpc_path_guard.ts`, `shared/preview_hostname.ts`, `server/src/main.ts` | Toolbar, preview target resolution, origin and path restrictions, proxying and URL policy. Preserve the policy when changing UI or deployment topology. |
| Data/runtime | `src/db/`, `src/paths/`, `.web-dev/` (runtime-created), `runtime/native/`, `server/prisma/` | Core SQLite app/chat state, working directories, native Node dependencies, and separate gateway control-store schema. Generated source and runtime state currently have filesystem dependencies. |
| Generated app template | `scaffold/`, `src/web/template_branding.ts` | Starter project used by builds; keep this separate from the Seltra product frontend and commerce backend. |
| Web-port status | `docs/web-port/PRODUCTION-SYSTEM-DESIGN.md`, `RUNBOOK.md`, `ACCEPTANCE.md`, `BLOCKERS.md`, `channel_policy.md` | Records intended topology and actual acceptance gaps; use as migration evidence and update as architecture changes. |

The top-level core also has `assets`, `drizzle`, `e2e-tests`, `native`, `testing`, `tools`, `worker(s)`, and local packages. The desktop/web dependency graph is sizeable: package metadata has Electron, Vite, React 19, SQLite, PTY, Git, provider SDKs, and browser tooling together. The Seltra frontend currently uses React 18 and Next 16, while its backend is Nest 10/TypeScript 5. Directly sharing core renderer components will therefore need React/dependency and build-boundary decisions.

### What the web-port docs say is unfinished

The browser runtime has meaningful existing work (gateway, bridge, preview proxy, auth/session, model proxy, and focused tests), but its own `docs/web-port/ACCEPTANCE.md` and `BLOCKERS.md` do not claim full production acceptance. Noted open/partial items include full Plan-to-Build plus disconnect/reconnect E2E, preview readiness after dependency installation, preview token expiry/refresh, complete workspace/token isolation matrices, and GitHub/Vercel publish flows. The production design also explicitly calls out filesystem state and resource isolation as incomplete. Treat the screenshots as evidence of the desired interaction, not proof all runtime paths are production-ready.

## Proposed target system

```mermaid
flowchart LR
  Browser[Seltra Next.js on Vercel]
  WebAPI[NestJS business API on Render]
  DB[(Seltra platform database)]
  CoreAPI[Core AI/control service on Render]
  Worker[Isolated app runtime worker]
  Repo[(Durable app source / Git provider)]
  Preview[Isolated preview origin/router]
  Models[Model providers]

  Browser -->|session-authenticated product API| WebAPI
  WebAPI --> DB
  WebAPI -->|short-lived scoped service request| CoreAPI
  CoreAPI -->|job, events, scoped result| WebAPI
  CoreAPI --> Models
  CoreAPI --> Worker
  Worker <--> Repo
  Browser -->|short-lived preview session| Preview
  Preview --> Worker
```

The diagram's worker, durable source provider, and dedicated preview router are target components, not all features present today. An initial release may keep the core gateway and runtime together on a Render service while the boundary is proven, but only behind resource controls and with explicit persistence/restart behavior. Do not expose internal loopback RPC or arbitrary worker ports to browsers.

### System-of-record boundaries

| Concern | Owner | Boundary rule |
|---|---|---|
| Login, identity, tenant/workspace membership, entitlement, billing, payment, merchant/store/product/order data | Seltra Nest backend and its database | Core receives scoped, short-lived authorization claims or a service credential; it must not independently decide what a customer has paid for. |
| Prompt execution, model selection/orchestration, plans, tool calls, generated source edits, build/test jobs | Core service/runtime (subject to mapping against existing `backend/src/ai`) | Accept typed commands and return typed events/results; persist actor/workspace/app/job IDs for authorization, metering and support. |
| Generated app source and versions | Durable app repository/storage policy to be decided | A Render local directory can be a working copy, not the only canonical copy. Commit/checkpoint before reporting durable success. |
| Seltra commerce data used by generated store | Seltra backend APIs | Core-generated code should use documented, scoped APIs. It should not read the Seltra database directly or receive payment-provider secrets. |
| Preview lifecycle and preview routing | Core runtime initially; isolated preview service/router as it scales | Use opaque short-lived scoped preview sessions, isolated host/site origin, strict target allowlists, WebSocket support as needed, and no ambient Seltra auth cookie. |
| Customer browser UI and navigation | Seltra Next frontend | The Builder design, chat/workbench/workspace/workflow shell, auth, dashboard and product pages remain frontend-owned. |

## Safe integration plan

### 1. Inventory and freeze contracts before code movement

- Map Seltra's current AI pipeline and core agents against each builder workflow, tool, prompt, and persistence feature. Choose one owner for each capability; avoid nested builder orchestration.
- Capture the flows shown in the screenshots: conversation/plan/build, generated files and todos, preview loading, select-to-edit/annotate, device sizes, URL entry/history, reload, open in browser, and expanded preview. Document their RPC calls and failure/reconnect behavior.
- Pin the exact core revision and record the core's license boundary. Its README says files outside `src/pro` are Apache-2.0 and `src/pro` is Fair Source; `package.json` metadata says MIT. Since many AI/tooling paths live under `src/pro`, have counsel/maintainers resolve applicable source and distribution terms before copying or packaging code. Do not infer a blanket MIT license from package metadata.
- Define versioned request/event schemas (OpenAPI plus JSON Schema/Zod-compatible definitions) in a shared contract package or generated artifacts. Suggested first operations: create/resume build job, answer plan question, cancel job, subscribe/reconnect to events, list/read/write generated files through authorized operations, start/stop preview, retrieve preview session, and report health/capabilities.

### 2. Establish the service boundary

- Deploy core as a private/internal Render service first. Keep Vercel as static/server-rendered Next UI; route its product calls to the existing Nest backend.
- Nest validates the Seltra session, workspace membership, app ownership and entitlement, then sends a short-lived signed service token (or server-to-server credential plus scoped claims) to core. Core verifies issuer, audience, expiry, tenant/app scope, allowed operation, and request size. Never forward browser-supplied user IDs as authorization.
- For long generation, return a job ID quickly and stream durable/replayable events. Support reconnect from an event cursor; handle cancellation and idempotency. Avoid relying on a long-running Vercel request as the worker lifetime.
- Initially proxy event stream through Nest for a single public origin and simpler browser auth. If direct browser-to-core streaming is needed for latency, mint a narrow, short-lived stream token through Nest; do not expose Render service credentials.
- Keep model provider keys only in the server-side core or a secrets manager. Apply per-tenant budgets/concurrency from Seltra entitlements and persist metering to Seltra's platform records (or a clearly defined shared usage contract).

### 3. Refactor core away from its product renderer incrementally

- Keep the existing browser runtime as an implementation reference; make a service entry point that does not serve the core React app. Separate auth adapter, job API, event transport, runtime orchestration, persistence, and preview endpoints.
- Replace assumptions that browser actions can invoke general `window.electron` IPC with explicit server-owned commands. Keep a narrow compatibility adapter during migration, then remove unused Electron shim and desktop APIs from the web service only when their dependencies are gone.
- Do not copy `src/` wholesale into `seltra-web/backend`. It mixes renderer, Electron, native runtime, business-agnostic tool logic, and FSL-licensed `src/pro`. Prefer extracting small typed packages or wrapping a separately deployed service.
- Make generated-app filesystem operations resolve from an authorized app/workspace identity to a server-chosen root; retain path guards and reject arbitrary paths/ports. Do not let request payloads select host paths or proxy destinations.

### 4. Keep Seltra UI, reuse the preview capability

- Implement a Seltra-owned preview shell and toolbar in the existing workbench layout. Extract or reimplement only the preview controls/interaction from `src/components/preview_panel/`; keep their visual design native to `frontend`.
- Add a `PreviewAdapter` interface in the Next UI, with operations for active preview URL, navigation, reload, viewport/device preset, selecting an element, annotation/edit intent, open-in-new-tab, and console/status events. Implement it with the core's authenticated preview/job endpoints, not by coupling Seltra pages to `window.electron`.
- Element selection/annotation requires an instrumented preview client or injected bridge running inside generated app content. Treat that content as untrusted; constrain messages by origin, preview session, app/run ID, and schema. The toolbar may send a selected element description to the AI job, but the core must revalidate authorization and never trust DOM-provided file paths.
- Put previews on a separate site/registrable domain where practical (for example, distinct preview domain), with no Seltra session cookies, restrictive CSP, correct `frame-ancestors`, and short-lived scoped tokens. Plan for generated app WebSockets and asset paths. “Open in browser” should open a validated preview session URL and must not leak a long-lived bearer token in referrers/logs.

### 5. Preserve deployment and data safety

- Keep `frontend` deploys independent on Vercel and Nest business API on Render. Add core service as a separate Render deployable; roll it out behind a feature flag for internal users, then a small cohort. Define API timeouts, health/readiness, rate/concurrency limits, graceful shutdown, and rollback to the current builder path.
- Do not assume Render local filesystem survives deploys. The core docs say `.web-dev` currently houses runtime apps, user data, temp, logs and fallback control state; without an attached persistent disk those are ephemeral. Persist generated source/version checkpoints and required app/chat/job metadata before success. A persistent disk alone is single-instance and is not a multi-worker durability design.
- Core's production design identifies missing durable queue/leases and hard per-app CPU/memory/PID/disk limits. Generated code, package install scripts, builds and browser tests are untrusted workloads. Until isolated workers/orchestrator limits exist, sharply cap concurrency, time, output, child processes, and disk; do not advertise strong tenant isolation based on the gateway alone.
- Keep Seltra's platform DB separate from each generated application's customer DB. Never put generated app files, `node_modules`, raw model prompts, payment credentials, provider keys or customer database contents in Seltra platform tables.
- Use separate secret scopes for model calls, Git/source persistence, and business APIs. Core must not get payment processor credentials. Rotate credentials independently and redact secrets from logs/tool output.

## Recommended repository shape after extraction

Keep current deployable boundaries while the contract matures:

```text
seltra-v5/
├── seltra-web/
│   ├── frontend/                  # Seltra UI + preview toolbar/shell using PreviewAdapter
│   └── backend/                   # auth/tenant/business API + AI-core client/proxy
├── ai-core-service/               # extracted service adapter/control API (or separately versioned repo)
├── ai-runtime-worker/             # later: isolated generated-app execution
└── packages/
    └── seltra-ai-contracts/       # versioned request/event/preview schemas, no secrets
```

This is an example target, not a request to move files now. The core may stay in its current separate repository while the service API is extracted; pin a revision/container image and publish a compatibility version rather than using a moving branch.

## Phased delivery and release gates

1. **Discovery/contract:** reconcile the two AI systems, list core dependencies and FSL paths, define app identity/source durability, and approve schemas. Gate: no browser-visible change and a reviewed threat/data-flow diagram.
2. **Backend adapter:** add Nest client, scoped server-to-server auth, job records, idempotency, cancellation, metering and event reconnection against a non-production core. Gate: tenant isolation and retry/restart behavior verified.
3. **Internal vertical slice:** behind feature flag, use Seltra chat/workbench to start a build and display progress/result; keep production fallback. Gate: repeatable Plan/Build, failure and reconnect flow with durable checkpoints.
4. **Preview integration:** ship Seltra-owned preview shell with navigation, reload, device mode, open-in-browser, element select and annotation via adapter. Gate: origin/token isolation, XSS/message validation, WebSocket/assets, expiry/revocation, and browser tests.
5. **Controlled rollout:** staged traffic, metrics and rollback; compare build success/latency/resource use and reconcile usage charges. Gate: no cross-tenant access, no lost completed work on deploy/restart, and acceptable error/latency budgets.
6. **Scale hardening:** durable queue/source, isolated workers, resource quotas, cleanup and dedicated preview routing before materially increasing concurrent tenants.

## Decisions required before production cutover

- Is `v5-core` intended to replace parts of `backend/src/ai`, or should its runtime only execute code produced by Seltra's existing agents?
- What is the canonical durable location for each app's source, history, generated assets and chat/build history?
- Should the initial API stream pass through Nest or use a short-lived direct core stream token?
- Which core modules are licensed for server deployment and redistribution, especially `src/pro`?
- What initial concurrency, runtime duration, storage limit, model budget and preview expiry will each plan receive?
- Which domains will serve Seltra, the API and untrusted generated previews?

## Evidence and limitations

This report inspected repository manifests, the core README and `docs/web-port/PRODUCTION-SYSTEM-DESIGN.md`, `ACCEPTANCE.md`, `BLOCKERS.md`, `channel_policy.md`, plus source locations for `server/src/main.ts`, `src/web/runtime_main.ts`, `src/web/rpc_server.ts`, `src/web/client/`, `src/components/preview_panel/`, and the Seltra frontend/backend trees. It did not read `.env` files, inspect production Render/Vercel settings, run code, or test deployed behavior. Core documentation itself describes open acceptance gates; deployment and security readiness must be confirmed separately before cutover.
