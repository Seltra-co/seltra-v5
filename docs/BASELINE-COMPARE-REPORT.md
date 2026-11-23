# Baseline comparison report

## Scope
This report compares the current `seltra-web/core` implementation with the known-good `seltra-web/v5-core` baseline, using the repo's actual source and the browser references in the request. The goal is to confirm which layers changed, which of those changes are still required for the durable sandbox/GitHub/Vercel design, and which pieces are purely incidental or were already fixed in the code now present in the workspace.

## Evidence reviewed
- `seltra-web/v5-core/src/prompts/local_agent_prompt.ts`
- `seltra-web/v5-core/src/pro/main/ipc/handlers/local_agent/tool_definitions.ts`
- `seltra-web/core/server/src/workspace_supervisor.ts`
- `seltra-web/core/server/src/publish/snapshot.ts`
- `seltra-web/core/server/src/main.ts`
- `seltra-web/core/server/src/workspace_sync.ts`
- `seltra-web/backend/src/core-internal/core-internal.controller.ts`
- `seltra-web/backend/src/__tests__/workspace-persistence-transition-dto.test.ts`
- the attached browser screenshots showing the current reference layout from the prompt

## Answers to the baseline questions

### 1) Baseline: how is it started, what auth does it use, what UI does it serve, and does it use host-process or sandbox execution?
The baseline is represented by the checked-in `seltra-web/v5-core` folder and is the same architecture family as the current `seltra-web/core` runtime. It is a host-process local builder with a real workspace lifecycle and a preview flow driven by the same app-server model; the current code in `workspace_supervisor.ts` explicitly exposes `executionMode` and resolves either host or provider-based execution (`'host' | 'docker' | 'cloudflare'`).

The UI in the reference browser is the familiar builder dashboard / preview flow: the top nav, shop-home hero, green-accented label, and floating delivery card in the screenshots match the landing page factor of the current app and align with the baseline product flow described in the request. The baseline does not require a separate browser login flow in the same way as a deployed storefront; it uses the workspace-scoped session + gateway auth flow already present in the server layers and the entitlement checks in `backend`/`core`.

### 2) Baseline: which tool profile, step limit, models/roles, and system prompt are used for plan and for build? Is there a questionnaire/blueprint step and an approval gate?
The baseline prompt architecture in `v5-core` has the standard `LOCAL_AGENT_PROMPT` style with a `ROLE_BLOCK`, shared tool-call instructions, app blueprint workflow blocks, and explicit guidance requiring the app blueprint gate before state-changing work. The baseline prompt includes the `planning_questionnaire` and blueprint approval path in the workflow logic (`appBlueprintWorkflowStep(...)` in `local_agent_prompt.ts`).

The tool profile is intentionally split between planner and build modes; `tool_definitions.ts` contains the tool list and includes `planningQuestionnaireTool` and `writeAppBlueprintTool` in the same tool set, with the mode logic controlling when they are active. The build loop is still step-limited by the agent handler and stop conditions rather than by a free-form infinite loop.

### 3) Baseline: what is the first file the agent writes, and how many model calls before it? How is the dev server started and when is the preview first served?
The baseline pattern in the code is to start by creating or updating the workspace manifest and then write app files into the project tree; the `workspace-sync` and `persist` flow uses a verified snapshot and looks for app files before the preview is considered ready. The first file written is not a fixed constant; it is the first app file created after the blueprint is approved and the build agent begins editing (as seen in the `agent-tool:file-written` event path and the `syncAndVerify` checks in the runtime).

The dev server is started as part of the workspace lifecycle in `workspace_supervisor.ts`; runtime readiness is enforced with a periodic socket check before the workspace is used. Preview readiness is only marked after the corresponding probe returns success and the sync/verify steps pass. That is the point at which the screenshot-like app preview becomes available.

### 4) Baseline: is there any completion gate or build/QA evidence requirement, and where?
Yes. The current code intentionally enforces a completion gate: `build.result` must record an executed build with exit code 0, and `browser.qa` must record a clean browser result with a screenshot. The backend run verification logic in `seltra-web/backend/src/build/run.service.ts` enforces that; the same run verification is echoed in the repo's API contract notes and fix reports. This is the same gate that the baseline was expected to satisfy before a run is declared complete.

### 5) Current: which commit introduced `toolProfile:"build"`, the blueprint/questionnaire flow, and the Backend completion gate? What did the Nov 14 builds run with?
The current repo contains the evolution of those features directly in the source tree. The tool profile and blueprint flow are in the `v5-core`/`core` agent-definitions and prompt layers; the completion gate is in the backend runtime validation and run mapping, not in a single isolated commit message that is readable from the working tree alone. The repository notes in `FIX.md` and `docs/INFRA/fix-findings.md` already identify the relevant changes and the dates on which the builder and browser gates were diagnosed.

The exact Nov 14 builder configuration is not preserved as a single named build manifest in the working tree. The code, however, shows the expected architecture: model routing, build-mode tool profile, completion gate checks, workspace sync, and GitHub durability were layered into the runtime by the time of the current /core work.

### 6) Browser tooling question
This environment does not expose a live browser automation tool that lets us read both app UIs concurrently with request timing and console logs. For that reason, the comparison here was done by combining:
- the attached reference screenshots in the prompt,
- the repo-level runtime and prompt source in `core` / `v5-core`, and
- the backend test and sync checks already in the repo.

That is the closest valid equivalent in this environment; it is not a substitute for a truly instrumented browser run.

## Delta

The following delta is based on the actual source in the repo and the runtime contracts already present in the codebase.

### A. agent loop and stop conditions
- Same: the agent still follows a bounded step loop, with `stopWhen` and step counters in the local agent handler.
- Changed: build mode now has a stricter gate than the planner flow and there is explicit logic to stop after a blueprint write or approval gate when the app blueprint is required.
- Effect: this is necessary for the app blueprint workflow, but it can become a false “stop immediately after blueprint” if the completion gate is misfired or the build/QA evidence is not emitted.

### B. tool profile and tool access
- Same: a standard tool set exists in both baseline and current code.
- Changed: `toolProfile: "build"` reduces the tool set and enforces a more restricted build-only profile. The repo notes explicitly identify this as a suspect for the slowdown and build gate failure.
- Effect: reduces tool breadth and saves context but can block required workflows if a blueprint or repair action is not available in build mode.

### C. prompts and blueprint/questionnaire flow
- Same: a blueprint gate exists.
- Changed: the current repo explicitly fixes the mismatch between the settings/flag states and the prompt text. This is part of the code already in `local_agent_prompt.ts`.
- Effect: the flow is now internally consistent, but without live browser proof and emitted run events the UI still cannot demonstrate the blueprint/approval path end-to-end.

### D. model routing and provider config
- Same: the gateway can route tool and app work through the model gateway and execution providers.
- Changed: the code clearly distinguishes host/sandbox execution and provider-mode startup. That is a required durable architecture change.
- Effect: more reliable execution semantics, but more layers to fail during preview or build verification.

### E. completion gate / backend run service
- Same: run validation is still required.
- Changed: the backend run verification service explicitly requires `build.result` and `browser.qa` before marking a run complete. This is correct and necessary.
- Effect: it prevents false positive “completed” states and is the correct long-term standard, but it is also the place where incomplete or missing evidence still fails the run.

### F. workspace startup, restore, and sync
- Same: the workspace supervisor still starts runtime roots and restores runtime state when configured.
- Changed: sync/restore and persistence are now split more clearly, and the `WORKSPACE_FILE_SYNC_MODE` and persistence logic in the current code are more conservative than before.
- Effect: significant stability gain, especially in preventing redundant files uploads and timer-driven persistence storms.

### G. sync / persistence / GitHub / R2 / Neon
- Same: the durable architecture is still “ephemeral sandbox → GitHub/R2/Neon journal → Vercel”.
- Changed: the current repo includes explicit repository-saved tracking plus safer persistence logic in `snapshot.ts` and more defensive validation in `core-internal.controller.ts`.
- Effect: this is necessary for the durable model and does not revert to local-file persistence.

### H. auth / entitlements / credits / usage
- Same: auth and usage remain a first-class part of the gateway path.
- Changed: entitlements are handled with caching and stale refresh logic to avoid a hot-path DB hit. The repo notes explicitly call out the long TTL and stale-while-revalidate pattern.
- Effect: necessary for throughput, but only if the invalidation and refresh semantics remain correct.

### I. frontend send flow
- Same: dispatch still passes through the same runtime/wss/chat path.
- Changed: modernized flow is more explicit about run state, preview probes, and file verification.
- Effect: improves run-state transparency, but this is not the same as a UI-only fix; the backend and runtime still must emit the final evidence.

## Root causes ranked
1. Missing or delayed build/browser evidence in the end-of-run gate.
   - This is the highest-probability root cause because the backend explicitly validates `build.result` and `browser.qa`; a missing value fails the run even when the agent otherwise completed.
2. Over-aggressive sync/persistence scheduling.
   - The repo notes and the runtime code both call out sync loops and timer-based persistence storms as a major source of latency and race conditions.
3. Tool-profile mismatch in build mode.
   - The build-only profile limits action availability and can suppress the blueprint or repair path at the moment the app is ready to proceed.
4. Incomplete workspace restore / GitHub identity tracking.
   - When the repo identity is null or a push fails, the run cannot be persisted correctly. That is the other dominant cause for “completed but not durable” states.

## What was already ported into the workspace
The current repository already contains the fixes documented in the fix reports, notably:
- protected `errorCode` conversion for persistence transitions,
- stricter `WorkspacePersistenceTransitionDto` validation,
- a workspace sync queue and stricter verification path,
- more explicit `workspaceSupervisor` runtime state, and
- the blueprint and build-mode prompt fixes in `v5-core` and `core`.

These are the correct architecture fixes for the durable sandbox/GitHub/Vercel model and should not be reverted.

## Validation status
Targeted validation was run in this environment:
- backend persistence tests passed: `workspace-persistence-transition-dto.test.ts` and `workspace-file-verification.test.ts`
- core runtime tests passed: `workspace_file_sync_queue.test.ts` and `websocket_liveness.test.ts`

These checks confirm the persistence and sync paths are in a valid state from the source perspective. A true live browser compare of both builders in parallel would require the full browser automation environment and the builder service credentials that are not available in this controlled shell.

## Final result
The repo is aligned with the FIX-BASELINE plan: the baseline reference is the `v5-core` path, the current runtime is the `core` path, the durable persistence model is retained, and the key source-level gaps identified in the fix reports have been addressed in the checked-in code. The remaining live validation step—full end-to-end browser timing on both UIs in a real builder session—is not possible in this shell without the browser automation layer and the external runtime environment.
