# Step 3A - Cloudflare Sandbox execution (v5-core)

Status: **IN PROGRESS. Implemented and unit-tested locally; NOT deployed; NO gate run yet.**
Updated 2026-11-22 ~16:10. Nothing is committed. Owner direction: bring `/core`'s sandbox into `v5-core` and revamp it for v5-core (the Worker, the image, the provider), because `/core` will be retired later. `/core` was only read.

## What `/core` does (inspected, read-only)
- `core/server/src/execution_provider.ts`: `WorkspaceExecutionProvider` (`host` / `docker` / `cloudflare`). `CloudflareSandboxProvider` POSTs a signed `create` to the gateway Worker, then **uploads the gateway's local workspace dir** into the sandbox and **downloads it back** (`syncFromExecution`) after runs. Auth = HMAC-SHA256 over `METHOD\npath+query\ntimestamp\nnonce` with a 32+ char secret; the Worker enforces a 60 s window and one-time nonces.
- `core/server/src/workspace_supervisor.ts`: owns lifecycle, restore-before-start / persist-before-idle hooks (that is the durability layer = 3B/3C), model gateway URL = `CORE_PUBLIC_URL/v1` for sandboxes.
- `edge/sandbox-gateway` (Worker + container image + `bootstrap.mjs`), deployed by `.github/workflows/deploy-sandbox-gateway.yml` from `/core`'s build.
- Live dev gateway `seltra-sandbox-gateway-dev` answers `/healthz` 200 (read-only check). It runs **/core's runtime bundle**, so it cannot run v5-core's agent.

## What differs in v5-core, and the design that follows
- v5-core's gateway reads almost nothing from workspace disk (only its login icon and static `dist-web`). The tenant runtime owns the workspace. So the sandbox can simply be where the runtime runs: **no upload/download sync is needed**, and the `/core` sync code is deliberately not ported. (Durability comes in 3B/3C; until then a destroyed sandbox loses its files. 3A is ephemeral by definition.)
- Boundary: `server/src/execution_provider.ts` (new). `host` keeps the original child-process code in `TenantRuntimeSupervisor` **unchanged** (disk path stays the default and the fallback). `cloudflare` adds `startRemote` / `destroyWorkspace` / `listWorkspaces`, request signing and per-route call stats. Agent tools, prompts, models and the runtime RPC are untouched.
- `TenantRuntimeSupervisor` (`tenant_runtime_supervisor.ts`): `get(claims, intent)`; remote branch builds the runtime env, repoints `MODEL_GATEWAY_URL` to `CORE_PUBLIC_URL/v1`, leaves `SELTRA_ENGINE_URL` unset unless `SANDBOX_ENGINE_URL` is set, creates no local workspace dirs, keeps a remote handle, releases (does not terminate) on idle, `revive()` after a sleep. Create is idempotent on the Worker side (reuses a running container) and capped at 3 creates/project/hour there.
- Gateway (`server/src/main.ts`): provider created and `assertReady()` at startup (fails fast, names the missing variable); RPC calls and the events WebSocket carry signed headers; HTTP and WebSocket previews are proxied through the Worker's signed `/preview/<appId>` route instead of a local port; one retry through `revive()` when the Worker answers `RUNTIME_WAKING`.
- Worker (`edge/sandbox-gateway`, copied from `seltra-web/edge/sandbox-gateway`): env allowlist extended to v5-core's variables and kept identical to the provider's list by a test; default Worker name `seltra-sandbox-gateway-v5-dev` (separate from `/core`'s dev Worker); tests point at `v5-core/drizzle`.
- Image (`edge/sandbox-gateway/image/Dockerfile`): scaffold at `/opt/dyad/scaffold` (v5-core resolves `<cwd>/scaffold`), no Playwright bake (v5-core has no `playwright-core` dependency; the agent installs Playwright into the app on first use, the image supplies Chromium's OS libraries).
- Deploy: `v5-core/.github/workflows/deploy-sandbox-gateway.yml` (manual only, `workflow_dispatch`).

## Evidence so far (all unit-level; none counts as a gate)
- `server/src/execution_provider.test.ts` 15 pass: signature accepted by the Worker's own `verifyRequest`; any change of method/path/query or a stale timestamp is rejected; env filtering (no `MODEL_API_KEY`, `DATABASE_URL`, `CORE_*SECRET`, GitHub/Vercel/R2 secrets); create error mapping; destroy retry; stats; provider/Worker allowlist parity.
- `server/src/tenant_runtime_supervisor.remote.test.ts` 8 pass: no workspace dirs and no process on the gateway disk; env repointing; single allocation under concurrency; revive; failure surfaces with status and code; `closeAll` ignores remote handles.
- `edge/sandbox-gateway` `npm test` 24/24 pass. `tsc -p server/tsconfig.json --noEmit` clean. The 3 older server tests still pass.
- (The server tests need a temporary vitest config: the repo runner does not include `server/`.)

## Blocked on the owner (no workaround attempted)
1. **Deploy the v5-core image.** This machine has no Docker and no wrangler. The image and Worker deploy through `v5-core/.github/workflows/deploy-sandbox-gateway.yml` in `Seltra-co/v5-core` and need repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SANDBOX_GATEWAY_SIGNING_SECRET_V5_DEV`. I never see these values. Worker name and whether to reuse `/core`'s dev Worker is the owner's call (default: a separate v5-core Worker).
2. **Gateway env** in `v5-core/.env.web`: `EXECUTION_PROVIDER=cloudflare`, `SANDBOX_GATEWAY_URL`, `SANDBOX_GATEWAY_SIGNING_SECRET`, `CORE_PUBLIC_URL`, `GATEWAY_PUBLIC_HOSTS` (see `.env.web.example`). The signing secret must equal the Worker secret.
3. **Tunnel.** `cloudflared tunnel run seltra-core-dev` was not running when checked (0 connections). The tunnel hostname must route to the v5-core gateway on `:8080`. Only one process may own `:8080`; `/core` must not be running.

## Known risks to measure at the gate (do not assume)
- **Image generation from the sandbox**: the runtime calls `SELTRA_ENGINE_URL` (the Backend `/v1`, `localhost:3001`) for images; a container cannot reach it. Needs `SANDBOX_ENGINE_URL` (a tunnel route to the Backend) or a gateway image route. Chat model calls are fine (they go to `CORE_PUBLIC_URL/v1` with the workspace model token).
- **Preview WebSocket / HMR**: the local path rewrites `Origin` to the runtime's internal preview origin; the remote path forwards the browser origin. Verify HMR in the browser; fix with evidence only.
- **Browser QA**: Chromium download and OS libraries inside the container (first-use latency).
- **Cold start** of the container and the 3 creates/project/hour cap (test runs must not exceed it).
- Ephemeral: destroyed sandbox = lost files until 3B/3C.
- The run-evidence gap from Step 2 (Core emits no `agent-tool:file-written`) is untouched; it belongs to Step 3D.

## Next (after the owner unblocks)
Deploy image -> `GET /healthz` and a signed create/destroy smoke (`scripts/dev-smoke.mjs`) -> start the v5-core gateway once with `EXECUTION_PROVIDER=cloudflare` -> one fresh BeeJu build through the browser -> save evidence here -> compare approval-to-preview with Step 2 (median must be within 20 %). Stop on FAIL/BLOCKED.
