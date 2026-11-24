# Seltra V5 implementation and architecture report

**Purpose:** Give Codex/Copilot a source-oriented map for tracing defects and
implementation gaps across the Seltra app builder. Paths below are relative to
the repository root. This maps the production architecture and the files on its
critical paths; it is not a line-by-line inventory of every test, asset,
generated file, or vendored dependency.

**Safety note:** Provider credentials and gateway secrets belong in local
environment configuration. This report does not document or reproduce values
from `.env.web`.

## 1. Mental model

This checkout has two ways to run the product:

1. **Desktop:** Electron's privileged main process owns SQLite, app files,
   processes, provider calls, and native integrations. A sandboxed React
   renderer uses a validated preload IPC bridge.
2. **Browser/web runtime:** A Node runtime reuses much of the same handler and
   domain code behind a gateway. The browser gets a web IPC bridge; the gateway
   authenticates users and forwards allowed calls to the headless runtime.

These are related implementations, not interchangeable deployment modes. The
web runtime adapts or disables desktop capabilities and has its own startup,
auth, RPC, and filesystem boundaries.

```text
Desktop:
React renderer -> preload allowlist -> IPC contracts/handlers
              -> services -> SQLite / app files / model providers / processes
              <- stream and event channels <-

Web:
Browser renderer -> web bridge -> authenticated gateway
                 -> allowlisted RPC -> headless Node runtime
                 -> shared handlers/services -> .web-dev/apps and control state
```

For a reported symptom, first establish **which runtime**, **which chat mode and
execution backend**, and **which app directory** are involved. Many confusing
failures come from following the correct feature in the wrong runtime.

## 2. Desktop startup and request path

### Startup

- [`src/main_bootstrap.ts`](src/main_bootstrap.ts) is the small Electron entry
  point. It handles Squirrel startup separately and dynamically loads the main
  runtime so startup failures can be reported.
- [`src/main.ts`](src/main.ts) is the privileged process. It registers IPC
  handlers before `app.ready`, configures protocol/window behavior, initializes
  SQLite and user state, and coordinates cleanup and recovery.
- [`src/ipc/ipc_host.ts`](src/ipc/ipc_host.ts) composes the handler groups.
  Adding an implementation without registering its handler here leaves it
  unreachable from the renderer.
- [`src/renderer.tsx`](src/renderer.tsx) mounts React, TanStack Query, Jotai,
  the chat stream provider, telemetry configuration, and renderer-side event
  listeners.
- [`src/preload.ts`](src/preload.ts) exposes a narrow `electron` bridge. It
  validates invoke/send/receive channels against
  [`src/ipc/preload/channels.ts`](src/ipc/preload/channels.ts); it does not
  expose the raw `ipcRenderer`.

### Renderer-to-main boundary

The normal call path is:

1. A route/page/component calls an IPC client method, usually through a hook.
2. Channel names and Zod input/output schemas are defined in
   [`src/ipc/types/`](src/ipc/types/) and shared contract helpers in
   [`src/ipc/contracts/core.ts`](src/ipc/contracts/core.ts).
3. The preload allowlist is derived from those contracts.
4. The corresponding handler is registered by `ipc_host.ts`; handlers call
   shared services and return a result or a classified error.
5. Main-to-renderer streams and lifecycle events use receive/event contracts.
   Chat streaming has its own transport and state management in
   [`src/chat_stream/`](src/chat_stream/).

When changing an IPC-backed feature, verify all four surfaces: contract,
registration, preload allowlist, and renderer hook/UI. Also preserve app
identity checks and operation coordination for mutations. IPC and operation
rules are documented in [`rules/electron-ipc.md`](rules/electron-ipc.md) and
[`rules/app-operation-coordination.md`](rules/app-operation-coordination.md).

### State and persistence

- [`src/db/schema.ts`](src/db/schema.ts) defines local entities including apps,
  chats, messages, settings-related records, and agent state.
- [`src/db/index.ts`](src/db/index.ts) opens the SQLite database under the
  current user-data path and applies migrations from [`drizzle/`](drizzle/).
- [`drizzle.config.ts`](drizzle.config.ts) points schema generation at the
  schema and migration directory.
- [`src/paths/paths.ts`](src/paths/paths.ts) resolves user data and generated
  app roots. On desktop, apps normally live under `~/dyad-apps` unless a custom
  directory is configured; tests and web runtime can override that.
- [`src/atoms/`](src/atoms/) holds renderer state (Jotai); persisted/backend
  entities should not be mistaken for atoms or vice versa. IPC-backed queries
  and mutations are generally wrapped by [`src/hooks/`](src/hooks/) using
  TanStack Query.

SQLite migrations are versioned SQL files; schema edits must include the
corresponding migration and follow [`rules/database-drizzle.md`](rules/database-drizzle.md).

## 3. Browser runtime and `.web-dev/apps`

### Processes and startup

The supported local entry point is `npm run web:dev`, not renderer-only Vite.
[`scripts/web/dev.mjs`](scripts/web/dev.mjs) creates a local state root
(default `.web-dev`, overridable by `DYAD_WEB_STATE_DIR`), including app,
user-data, and temporary directories. It starts the headless runtime, waits for
its loopback RPC endpoint, then starts the gateway and waits for its health
endpoint. The launcher requires Node 24.

[`scripts/web/build.mjs`](scripts/web/build.mjs) builds runtime and gateway
artifacts, runs TypeScript checks, and builds the renderer. The browser bundle
is emitted to [`dist-web/`](dist-web/). [`vite.web.config.mts`](vite.web.config.mts)
injects `src/web/client/install_bridge.ts` into the shared renderer entry point.
`npm run dev:web` is intentionally guarded as renderer-only and is not the
complete product.

### Browser RPC and security boundaries

- [`src/web/client/install_bridge.ts`](src/web/client/install_bridge.ts)
  installs a browser-side IPC-compatible bridge. It sends events and calls
  through the gateway's `/api/events` and `/api/rpc` endpoints.
- [`server/src/main.ts`](server/src/main.ts) is the gateway: it provides login,
  authenticated renderer delivery, RPC/event routes, session association, and
  forwarding to the runtime.
- [`src/web/runtime_main.ts`](src/web/runtime_main.ts) starts the headless
  Electron-compatible runtime, initializes shared handlers and persistence, and
  starts the RPC server.
- [`src/web/rpc_server.ts`](src/web/rpc_server.ts) checks runtime credentials,
  allowed channels, sessions, and app-scoped path arguments before dispatching
  registered handlers. It binds to loopback.
- [`src/web/channel_policy.ts`](src/web/channel_policy.ts) is the web capability
  policy. A desktop channel existing does not imply that it is available in
  web mode.
- [`src/web/rpc_path_guard.ts`](src/web/rpc_path_guard.ts) and its tests enforce
  workspace-root path constraints, including traversal and symlink cases.
- [`src/web/electron-shim/`](src/web/electron-shim/) supplies/test-drives the
  Electron compatibility surface used by shared code in the Node runtime.

Treat the browser, gateway, and runtime as separate trust boundaries. Browser
authentication is not the same credential as the runtime's server-side RPC
secret. Do not put the runtime secret in renderer code or bypass channel/path
policy when adding web features.

### How an app is created, edited, and previewed

The normal first-prompt flow is:

1. [`src/first_prompt/FirstPromptProvider.tsx`](src/first_prompt/FirstPromptProvider.tsx)
   creates an app and submits the initial chat request.
2. `registerAppHandlers` in
   [`src/ipc/handlers/app_handlers.ts`](src/ipc/handlers/app_handlers.ts)
   resolves a unique app folder, creates the app/chat records, copies a
   template, applies branding, and initializes Git.
3. [`src/paths/paths.ts`](src/paths/paths.ts) checks for
   `DYAD_WEB_RUNTIME=1` and `DYAD_APPS_DIR`. In web mode the configured path is
   the apps base; a relative app path is joined to that base by
   `getDyadAppPath`.
4. The web launcher sets `DYAD_APPS_DIR` to `<stateDir>/apps`. Therefore the
   default local layout is **`.web-dev/apps/<app-slug>/`**. This contains the
   generated app working tree. It is separate from the web control/user-data
   store.
5. Agent file tools such as
   [`src/pro/main/ipc/handlers/local_agent/tools/write_file.ts`](src/pro/main/ipc/handlers/local_agent/tools/write_file.ts)
   validate a relative mutation path and write beneath the app root. The
   renderer's editor-save route is also handled by `app_handlers.ts`.
6. [`src/components/preview_panel/PreviewPanel.tsx`](src/components/preview_panel/PreviewPanel.tsx)
   selects/runs the app through IPC. The shared
   [`src/ipc/services/app_runtime_service.ts`](src/ipc/services/app_runtime_service.ts)
   starts its configured project command with the app directory as its working
   directory and reports readiness/output. The web runtime resolves the
   preview target through its RPC/gateway path.

If generated files appear in the wrong place, trace the environment variable
from launcher → runtime process → `getDyadAppsBaseDirectory()` →
`getDyadAppPath()` → app handler/tool. Do not assume the repository's own
`userData/` or the gateway's control directory is the app root.

## 4. AI infrastructure and multi-agent workflow

### Request routing and model selection

[`src/ipc/handlers/chat_stream_handlers.ts`](src/ipc/handlers/chat_stream_handlers.ts)
is the stream entry/orchestration boundary. It prepares the chat turn, selects
the mode-specific route, and delegates local-agent turns to
[`src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts`](src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts).
The assistant output placeholder and later stream updates are tied to the chat
message persistence path.

[`src/ipc/utils/get_model_client.ts`](src/ipc/utils/get_model_client.ts)
resolves provider clients and connection routes. The implementation supports
API-key, local, Pro/engine, and subscription-backed inference; provider and
backend selection are not just a model-name lookup. Examples of provider
families in this path include OpenAI, Anthropic, Google/Vertex, xAI,
OpenRouter, Azure, Ollama, and LM Studio, with distinct Claude Code and Codex
subscription routes. `Auto` and some provider routes include candidate/fallback
selection.

Chat execution backend is stored per chat. See
[`src/shared/execution_backend.ts`](src/shared/execution_backend.ts) and the
`executionBackend`/`modelSelection` fields in
[`src/db/schema.ts`](src/db/schema.ts). Do not assume the current global model
setting determines how an existing chat is executed.

### Prompt and context assembly

- [`src/prompts/system_prompt.ts`](src/prompts/system_prompt.ts) and
  [`src/prompts/local_agent_prompt.ts`](src/prompts/local_agent_prompt.ts)
  provide the shared and local-agent prompt layers.
- `chat_stream_handlers.ts` contributes mode-specific context such as project
  rules, framework/testing state, and applicable integration context.
- Local-agent history is reconstructed from stored messages, including
  structured tool transcripts and context/recovery reminders.
- The current local agent uses formal AI SDK tool calls; older architecture
  material about custom `<dyad-*>` XML response processing is not a safe
  assumption for all modes. Compare
  [`docs/architecture.md`](docs/architecture.md) with the more current
  [`docs/agent_architecture.md`](docs/agent_architecture.md) and verify the
  active path in source.

### Agent loop and tool policy

`local_agent_handler.ts` runs a bounded `streamText` loop with a configurable
step limit (default 100). The available tools are assembled in
[`src/pro/main/ipc/handlers/local_agent/tool_definitions.ts`](src/pro/main/ipc/handlers/local_agent/tool_definitions.ts)
according to mode, consent, user status, settings, and tool capabilities.
Tool definitions and implementations are separate: adding a tool requires both
an implementation under
[`src/pro/main/ipc/handlers/local_agent/tools/`](src/pro/main/ipc/handlers/local_agent/tools/)
and registry/policy wiring.

Ask is read-only, Plan uses planning-oriented tools, and Build uses an explicit
restricted set. Agent mode is the broader tool-using loop. Tool access should
not be widened by changing prompt text alone; verify mode resolution, registry
filtering, consent, and `modifiesState`/read-only guards.

### Delegated agents

Delegation is a bounded capability, not an unconditional swarm for every user
request. The root agent gates Explorer/Implementer use by mode, Pro/settings,
and consent. Tool entry points live in
[`src/pro/main/ipc/handlers/local_agent/tools/subagent_tools.ts`](src/pro/main/ipc/handlers/local_agent/tools/subagent_tools.ts);
the manager and lifecycle are in
[`src/pro/main/ipc/handlers/local_agent/subagents/subagent_manager.ts`](src/pro/main/ipc/handlers/local_agent/subagents/subagent_manager.ts).
Children have constrained scopes; nested delegation and certain root-owned
operations are withheld. Threads and child messages are persisted, and startup
recovery reconciles interrupted work.

Experiment 2 extends this existing runtime rather than replacing it. Its
design/orchestration gates and intended boundaries are described in
[`docs/agent_architecture.md`](docs/agent_architecture.md) and
[`docs/experiment-2/AGENT-COORDINATION.md`](docs/experiment-2/AGENT-COORDINATION.md).
When debugging an experimental behavior, verify the gate is enabled and trace
whether the request actually meets its mode/tool eligibility.

### Streaming, transcript persistence, and verification

The local agent streams message updates and tool previews back through the chat
stream event path. Structured AI/tool messages are persisted to support
transcript reconstruction. Cross-window transport, queued turns, and turn
state are implemented in [`src/chat_stream/`](src/chat_stream/) and
[`src/state_machines/`](src/state_machines/).

Verification tools include type-check, test, pre-commit, and build commands,
but checks are substantially **prompt- and tool-driven**, not a mandatory
post-mutation gate in every mode. Build mode's restricted tool set does not
include those verification commands. Also, some incremental/final message
persistence failures are logged while streaming continues. These are important
diagnostic gaps when the symptom is “the AI said it finished, but the app is
broken” or “the response disappeared after reload.”

## 5. Frontend and workbench

- [`src/router.ts`](src/router.ts) assembles TanStack Router routes from
  [`src/routes/`](src/routes/); route files bind URLs to page components.
- [`src/pages/`](src/pages/) contains page-level compositions. `pages/chat.tsx`
  selects app/chat state and composes the chat and preview panes.
- [`src/app/layout.tsx`](src/app/layout.tsx) owns the product shell and global
  providers/listeners, including chat stream runtime, app-run output, preview
  errors, plan/integration/test events, screenshot handling, and navigation
  chrome.
- [`src/components/ChatPanel.tsx`](src/components/ChatPanel.tsx) composes
  messages, chat input, version pane, and chat controls. Individual chat UI is
  under [`src/components/chat/`](src/components/chat/).
- [`src/components/preview_panel/`](src/components/preview_panel/) contains
  the generated-app workbench: preview controls/iframe, file tree/editor,
  console/problems, versions/diffs, tests, deployment/database integrations,
  plan, and visual-editing surfaces.
- [`src/hooks/`](src/hooks/) binds UI to queries, mutations, and IPC. Use the
  existing hook and cache-invalidation patterns for IPC-backed work.
- [`src/atoms/`](src/atoms/) contains renderer-local and entity-keyed state;
  [`src/state_machines/`](src/state_machines/) contains explicit lifecycle,
  invocation, and coordination machinery.
- [`src/i18n/`](src/i18n/) contains localization; [`src/styles/`](src/styles/)
  and `src/components/ui/` provide styling and reusable primitives.

When a backend operation succeeds but the UI is stale, inspect both its
contract invalidation/event semantics and the renderer hook/listener. When an
operation is duplicated or appears to outlive a page, check its lifecycle
coordinator/state machine and root-level provider subscriptions before adding a
second local state mechanism.

## 6. Repository map

### Root-level folders

| Path | Role |
|---|---|
| [`src/`](src/) | Main product source: renderer, Electron main/preload, IPC, domain services, AI, state, and web adapters. |
| [`server/`](server/) | Web gateway; `server/src/main.ts` owns browser-facing auth and RPC/event forwarding. |
| [`scripts/`](scripts/) | Build, development, release, and maintenance tooling; `scripts/web/` owns the web lifecycle. |
| [`runtime/`](runtime/) | Web/deployment runtime support files (including runtime packaging assets). |
| [`scaffold/`](scaffold/) | Starter app templates copied when creating a generated app. |
| [`drizzle/`](drizzle/) | SQLite schema migrations. |
| [`packages/`](packages/) | Reusable packages; TypeScript config aliases include PostgreSQL schema classification/diff packages. |
| [`worker/`](worker/) and [`workers/`](workers/) | Worker code and worker build outputs/entrypoints; see the Vite worker configs and import sites before changing a worker. |
| [`benchmarks/`](benchmarks/) | Model/app-builder benchmark inputs and evaluation harnesses. |
| [`e2e-tests/`](e2e-tests/) | Electron/desktop Playwright end-to-end tests. |
| [`e2e-web/`](e2e-web/) | Browser-runtime Playwright tests. |
| [`testing/`](testing/) | Test harnesses, fakes, and local service fixtures. |
| [`docs/`](docs/) and [`rules/`](rules/) | Architecture/product docs and repository-specific implementation constraints. |
| [`assets/`](assets/) | Product icons, logos, and packaged static assets. |
| [`makers/`](makers/) and [`native/`](native/) | Packaging targets and native-module support. |
| [`dist-web/`](dist-web/) | Generated browser build output; do not treat as source of truth. |
| [`userData/`](userData/) | Local development/user state. Do not use this as the web app workspace or casually inspect/delete it. |

### Important root files

| File | Purpose |
|---|---|
| [`package.json`](package.json) | Dependencies and scripts: desktop `start`/`build`, web `web:dev`/`web:build`/`web:test`/`web:e2e`, lint/typecheck/test. |
| [`forge.config.ts`](forge.config.ts) | Electron Forge packaging, makers, native/runtime dependencies, and packaged resources. |
| [`vite.main.config.mts`](vite.main.config.mts) | Electron main-process bundling and deferred-bootstrap validation. |
| [`vite.preload.config.mts`](vite.preload.config.mts) | Preload bundle configuration. |
| [`vite.renderer.config.mts`](vite.renderer.config.mts) | Desktop renderer bundle configuration. |
| [`vite.web.config.mts`](vite.web.config.mts) | Web renderer build and web-bridge injection. |
| [`vite.sandbox-worker.config.mts`](vite.sandbox-worker.config.mts) | Sandbox worker bundle. Other `vite.*worker*.config.mts` files build specialized workers. |
| [`tsconfig.json`](tsconfig.json), [`tsconfig.app.json`](tsconfig.app.json), [`tsconfig.node.json`](tsconfig.node.json) | Project references and separate app/Node TypeScript targets. Use `npm run ts`, not direct `tsc`. |
| [`vitest.config.ts`](vitest.config.ts), [`vitest.eval.config.ts`](vitest.eval.config.ts) | Unit/integration and evaluation test configuration. |
| [`playwright.config.ts`](playwright.config.ts) | Desktop Electron E2E suite configuration. Web E2E uses `e2e-web/playwright.web.config.ts`. |
| [`README.md`](README.md), [`CONTRIBUTING.md`](CONTRIBUTING.md) | Product/runtime entry points and development/test instructions. |
| [`docs/architecture.md`](docs/architecture.md), [`docs/agent_architecture.md`](docs/agent_architecture.md) | Broad architecture and local-agent architecture. Check source for behavior where the older overview differs. |

### High-value `src/` directories

| Directory | Responsibility |
|---|---|
| `src/app/` | Product shell/layout and window chrome. |
| `src/app_run/` | App-run state, operations, transport, and renderer host/provider. |
| `src/app_wiring/` | Renderer event subscriptions and cross-machine facades. |
| `src/chat_stream/` | Turn lifecycle, streaming transport, queues, snapshots, and persistence adapters. |
| `src/components/` | User-facing React components, chat, workbench, and UI primitives. |
| `src/contexts/`, `src/atoms/`, `src/hooks/` | React providers, renderer state, and data/IPC integration. |
| `src/db/`, `src/paths/` | Database schema/connection and file-system path policies. |
| `src/ipc/contracts/`, `src/ipc/types/`, `src/ipc/preload/` | Validated IPC APIs, channel schemas, and exposure allowlists. |
| `src/ipc/handlers/` | Main/runtime request entry points, grouped by domain. |
| `src/ipc/services/`, `src/ipc/utils/` | Reusable process, Git, app-runtime, provider, and integration logic. |
| `src/ipc/processors/` | Response and other structured operation processors. |
| `src/main/`, `src/window_infrastructure/` | Electron lifecycle, settings/recovery, windows, and sessions. |
| `src/prompts/` | System, mode, agent, integration, and verification prompts/guides. |
| `src/pro/` | Pro/local-agent functionality and its main-process integrations. |
| `src/shared/`, `src/lib/` | Cross-layer domain types/schemas and general helpers. |
| `src/state_machines/` | Explicit operation/invocation lifecycles and coordination primitives. |
| `src/web/` | Browser bridge, gateway/runtime RPC, policy, path guards, and Electron adaptations. |

## 7. Where to start when locating a bug

| Symptom | Start here |
|---|---|
| UI is stale, duplicate, or stuck | Route/page → relevant `src/hooks/` → IPC contract → invalidation/event → handler; check `src/chat_stream/` and state machines for long-running state. |
| AI chose the wrong provider/model | Chat's persisted `modelSelection`/`executionBackend` → chat stream handler → `get_model_client.ts` → settings/connection route. |
| AI ignored a tool or used a forbidden tool | Mode resolution → local-agent handler → `tool_definitions.ts` inclusion/consent policy → tool implementation/guard. |
| Generated code is wrong or incomplete | Prompt/context builder → model/tool transcript → write/edit tool → app filesystem → exact verification tool/test output. |
| App created in wrong directory | Web launcher environment → runtime env → `src/paths/paths.ts` → create/import/copy handler → app record path. |
| Preview does not start | Preview panel selection → `runApp` IPC → `app_runtime_service.ts` command/package manager/port/readiness → logs/console/iframe target. |
| Works in desktop but not browser | Check `src/web/channel_policy.ts`, web adaptations, gateway auth/session, RPC allowlist/path guard, and web-only tests. Do not assume IPC parity. |
| Agent delegation hangs or vanishes | Root mode/eligibility gate → subagent tool → manager queue/thread persistence → startup recovery/finalization → renderer subscriptions. |

## 8. Confirmed limitations and gaps to keep in view

These are source- or documentation-backed constraints, not claims that a
specific user bug has been reproduced:

1. **Verification is not universally enforced.** The local-agent prompt and tool
   availability guide checks, but every mutation does not necessarily pass
   through a mandatory build/test gate. Build mode intentionally has a narrower
   tool set. For quality failures, distinguish “the model did not verify” from
   “verification ran and passed.”
2. **Visible stream success and durable transcript state can diverge.** Some
   local-agent incremental/final transcript persistence failures are logged
   while output continues. Check database writes and reload behavior when the
   report concerns lost or inconsistent chat history.
3. **Generated web app code executes on the runtime host.** The web app runtime
   starts the configured command with the generated app directory as its
   working directory. Do not describe this as container-isolated unless the
   deployed platform supplies that boundary. The web runbook says container
   quotas and egress restrictions require platform enforcement.
4. **Web mode is intentionally a subset.** The channel policy disables or
   adapts desktop-only capabilities. The runbook records that folder/ZIP import
   is unavailable, local development login is a single administrator account,
   and production preview-token/TLS/provider behavior still requires manual
   validation.
5. **Architecture documentation has different vintages.** The high-level
   `docs/architecture.md` explains the older XML-style response flow; the
   local-agent guide documents the newer tool-call loop and Experiment 2
   extension boundary. Use the active handler/tool registry as authority.
6. **There are multiple independent state roots.** Desktop app workspaces,
   desktop user data, web `.web-dev/apps`, and web control/user-data directories
   are distinct. A wrong root can look like failed persistence or missing files.

The local web runbook is [`docs/web-port/RUNBOOK.md`](docs/web-port/RUNBOOK.md);
the web seam and limitations are further documented in
[`docs/web-port/INVENTORY.md`](docs/web-port/INVENTORY.md) and
[`docs/web-port/DEVIATIONS.md`](docs/web-port/DEVIATIONS.md).

## 9. Validation entry points

- `npm run ts` — supported TypeScript check.
- `npm test -- <target-file>` — focused Vitest unit/integration test.
- `npm run web:test` — web bridge, RPC, path, and runtime focused checks.
- `npm run web:e2e` — browser-runtime Playwright suite.
- `npm run build` before desktop E2E when application code changes, then
  `npm run e2e <target-spec>`.
- `npm run web:build` before judging a production web bundle.

See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`docs/web-port/RUNBOOK.md`](docs/web-port/RUNBOOK.md)
for environment-specific prerequisites. For a code change, prefer the narrowest
test that crosses the affected boundary; add integration/E2E coverage when the
bug depends on real IPC, filesystem, process, or browser behavior.
