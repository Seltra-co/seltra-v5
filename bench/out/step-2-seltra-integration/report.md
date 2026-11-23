# Gate 2 — Seltra / v5-core integration

Status: **FAIL**  
Environment: local frontend and Core gateway with owner-confirmed test/staging Backend  
Browser: VS Code integrated browser (`1.146.0`); journey used `typeInPage` and `clickElement`  
Headless/external browser used: no  
Evidence: [run-1.json](./run-1.json), [run-2.json](./run-2.json), [run-3.json](./run-3.json), [run-4.json](./run-4.json), [run-5.json](./run-5.json), [run-6.json](./run-6.json), [run-7.json](./run-7.json), and blocked-state recordings in session storage

## Run results

| Run | Plan | Approval→first write | Approval→preview | Approval→idle | Model calls | Tool calls | Files |
|---|---|---:|---:|---:|---:|---:|---:|
| 1 | Not reached | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED |
| 2 | Not reached | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED |
| 3 | Not reached | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED |
| 4 | Not reached | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED | NOT MEASURED |
| 5 | Not reached | NOT REACHED | NOT REACHED | NOT REACHED | NOT MEASURED | NOT MEASURED | NOT MEASURED |
| 6 | Reached and passed initial create-app/dispatch | NOT MEASURED | NOT REACHED | NOT REACHED | 1 plan run; 2 tool-step errors observed | No app source write confirmed | pnpm-workspace.yaml only |
| 7 | Not reached | NOT MEASURED | NOT REACHED | NOT REACHED | NOT MEASURED | 4 Core RPCs observed | No meaningful source writes; starter scaffold only |

Run 1 created project `d6210287-3a4e-4033-8b4d-b6ebc65cd395` and Backend run `f7785303-36e6-411c-8fc8-fda89d35923a` (`coreTraceId`: `d6c48b5a-dcdc-4ea3-9e20-4c7648e9eccd`). After the focused CORS fix, Run 2 created project `0fdd3b69-f651-424d-ba03-89253272bb54` and Backend run `71953b48-7e31-4bb5-b0a1-5d0998d258ae` (`coreTraceId`: `6095bd10-98e6-4ba5-93ae-8a3246e044ac`). Run 3 created project `0e044fc7-30e8-4d18-8d0f-f8284b735fc0` and Backend run `504470ed-58a3-4475-80f6-2d40e0e8ac71` (`coreTraceId`: `3406325e-1a79-4bca-bbe8-58fefb9a6c1a`). The fresh Run 4 after reloading the local Backend created project `10c1a42d-ae62-44b2-93ca-32fce3bdbe1d` and Backend run `c8e48286-cb57-4f66-9cf4-bab94770d1e3` (`coreTraceId`: `9c3ac556-8743-4df0-90ad-ac8779d0478b`). All four remained at **Preparing your build status…**; none reached a plan, preview, or terminal/idle state.

The authorized fresh Run 5 created project `41d85810-4d27-411b-bd39-f3a867d3661c` and Backend run `8fb9180e-4b4a-40a1-bfd1-edcd4d128fc2` (`coreTraceId`: `aa482db6-a653-434a-8cab-d45ddda10361`). It reached Core's direct `create-app` handler but failed during Core's initial Git staging; it did not reach a plan, preview, or idle state.

## Run 1 — CORS / event transport

- Browser CORS preflights for Core workspace prewarm and builder intent failed at `2026-11-18T01:13:44Z`.
- The events WebSocket then returned HTTP 403 repeatedly (10 observed attempts, first at `01:13:49Z`, latest at `01:16:44Z`).
- The configured gateway origin list contains only `http://localhost:8080`, while the frontend is served from `http://localhost:3000`. Core's events handler rejects origins not in that list. Separate direct Core fetches fail browser CORS preflight.
- The focused fix added configured-origin CORS headers and `OPTIONS` handling, and added `http://localhost:3000` to the local allowed-origin list. Gateway typecheck, `web:test`, allowed-origin preflight, and rejection of an untrusted origin passed. Model settings were not changed.

## Run 2 — workflow dispatch

- The fresh run advanced through Backend builder-session creation, run creation, ticket issuance, ticket redemption, entitlement lookup, and run-event posts. Core `list-apps` and `create-app` RPC requests were also observed.
- At `2026-11-18T01:34:40Z`, the browser reported a 404 resource and `[builder] Workspace prewarm failed`; resource timing included `/api/workspace/prewarm`, but the exact response-to-URL association was not captured. This is a legacy frontend call: it is fire-and-forget for `user_send`, its failure is caught, and v5-core does not provide that route. It is not the blocking error.
- At `2026-11-18T01:35:37Z`, the browser logged `[agent-stream] Core workflow dispatch failed`. The UI remained at **Preparing your build status…**. The Backend session/run/ticket lifecycle requests succeeded, but the exact Backend/Core request and response that triggered the frontend catch were not preserved.
- No CORS denial appeared in the captured browser events. The underlying dispatch failure remains **unresolved**; investigate the Backend/Core integration boundary, not the optional prewarm route. Preserve this project and do not retry it.

## Run 3 — Backend proxy retest

- The same BeeJu prompt was submitted once through the visible integrated browser. No prewarm failure appeared; the page remained at **Preparing your build status…** at the 60-second check.
- At `10:14:26` and `10:14:44` browser-local time, HTTP 502 errors appeared. The latter coincided with `[agent-stream] Core workflow dispatch failed`. No plan or preview was reached.
- The optional direct Core `/api/builder/intent` request was reported aborted; the frontend catches it and uses its deterministic fallback. This is separate from prewarm and is not established as the blocking failure.
- Read-only local configuration inspection found Backend `CORE_PUBLIC_URL=https://core-dev.seltra.co` while frontend `NEXT_PUBLIC_CORE_URL=http://localhost:8080`. Because the new proxy targets `CORE_PUBLIC_URL`, this is a plausible mismatch, but the exact 502 source is not confirmed. No additional build was started.

## Run 4 — local Core target retest

- The Backend `.env` was changed to `CORE_PUBLIC_URL=http://127.0.0.1:8080`; the local Backend was restarted and compiled with zero errors before this test.
- Backend session, run creation, ticket issuance, and event requests succeeded. Browser resource timings showed `agent-tool:set-consent`, `list-apps`, and `create-app` through `POST /api/v5/builder/rpc/{channel}`, all HTTP 200. No prewarm failure/request appeared in the captured timings.
- The frontend then logged `[agent-stream] Core workflow dispatch failed`; the captured warning had `appId` and `chatId` undefined. No `distributed-machine:subscribe` or `distributed-machine:dispatch` RPC appeared in the captured sequence. The UI remained at **Preparing your build status…** with no plan or preview.
- The exact `create-app` response body/client error was not captured. The optional `/api/builder/intent` request was still aborted, but remains caught by deterministic fallback. Run details are in [run-4.json](./run-4.json).

## Run 5 — direct Core create-app failure

- The fresh test used the integrated browser and the direct Frontend→Core RPC path. Backend project/session creation, run creation, WebSocket ticket issuance/redemption, and run-event posts succeeded. The failure event was accepted with HTTP 200.
- Core's `create-app` handler failed while creating its initial Git commit: `Failed to stage all files` followed by `unable to write file .git/objects/...: Filename too long` and `.gitattributes: failed to insert into database`. The captured frontend diagnostic is truncated after 200 characters.
- Because `create-app` failed before returning, `appId` and `chatId` were undefined. No actor subscription/dispatch, plan, model/tool call, first file write, or preview was observed. The UI showed the retryable error instead of remaining on the “Preparing your build” fallback.
- This confirms the request reached Core; the observed blocker is in Core's template Git staging, not Backend tenant/run registration or Frontend-to-Core routing. The precise path or template entry causing Git's Windows `Filename too long` error has not been isolated. No second build was started. Run details are in [run-5.json](./run-5.json).

## Run 6 — short-state-root retest

- The owner authorized exactly one new project and the browser remained visible and signed in. The short permanent state root `C:\sw` was configured for the user and current Core shell. The existing `seltra-web/v5-core/.web-dev` directory was not moved, deleted or modified.
- `C:\sw` contains `apps`, `tmp`, and `tenant-workspaces` plus Core data directories. The Core process received the short root and created the tenant at `C:\sw\9e3e16a6bcd9-e0fcae7612891f1c8fca`. The expected Git object path was 94 characters. `.git/index` exists and `git status --short --branch` reports `main`.
- Health passed: Frontend `/dashboard` returned 200, unauthenticated Backend `/api/v5/builder/credits` returned 401, and Core `/` returned 302. `NEST_INTERNAL_URL=http://127.0.0.1:3001` was added to Backend `.env`; the Backend was restarted and compiled with 0 errors.
- The new project is `2b08d1a6-3d86-425d-97a6-95b471021c8a`. Its run is `afc649bd-2a1e-41af-8b99-aa773c14231a`; Core trace ID is `fd8b006a-3eb5-4529-996d-a7a941a73bbd`.
- `create-app` returned HTTP 200 after 9.320 seconds in browser resource timing (gateway measured 9.246 seconds). It returned app ID `1` and chat ID `1` to the frontend, and `distributed-machine:subscribe` and `distributed-machine:dispatch` both returned HTTP 200.
- Core's model began with `@cf/deepseek-ai/deepseek-v4.1-flash-1017`. The agent reached `planning` and applied `plan_llm` around 15:55:35Z, then reported tool-validation failures for `planning_questionnaire` and `write_app_blueprint` in the Core chat/trace. The first unambiguous generated artifact was `pnpm-workspace.yaml`, created at 16:01:58Z. No normal source file write or successful preview state was confirmed.
- The app runtime did start successfully and the Vite process was observed. However, frontend preview probes to `/api/preview/probe` repeatedly returned 404. The preview-restoring loop remained active, and the Backend run stayed `running`/`verifying` with no terminal error, preview, idle state or run completion.
- Backend route timings included session 5.021 seconds, run creation 6.243 seconds, ticket issue 4.065 seconds, ticket redemption 10.116 seconds, and event POST latencies around 5.759–8.940 seconds. The run remained open rather than reaching a recoverable terminal state.
- Run 6 did not pass Gate 2. The original Windows `Filename too long` failure was bypassed and initial Core dispatch is now working, but preview recovery and the no-terminal-state issue remain blocking. No retry or second build was started at that point. The owner later authorized two fresh Step 2 attempts; Run 7 below records the first.

## Run 7 — Core stream did not produce visible progress

- The owner authenticated in the integrated browser. A fresh project, `c43b156f-2b5d-41ce-b674-8ea81f98bbda` (`Beeju Service Modern Project`), was created through the UI and the canonical prompt was submitted through the composer. Backend run: `520646d2-b1e5-44cd-87bf-e23e953afe5c`; conversation: `1e99b586-15b2-414d-8952-6b7608622319`; Core trace: `77b0d3ff-6b16-43cc-a4c2-9a880fa91944`.
- Backend project/session/run creation and WebSocket ticket issue/redemption succeeded. Core created app `1` and chat `1`; `create-app` returned HTTP 200 in 11.226 seconds. Core then emitted `chat:stream:start`, and Backend recorded usage reservation and settlement.
- The integrated browser logged unhandled `window:query-invalidations` and `chat:stream:start` channels plus repeated Core frames without a channel. The UI stayed at **Waiting for v5-core progress...**. The preview remained blank at the last observation (`2026-11-19T12:20:07Z`); no app-specific source write, usable preview, or terminal/idle state was confirmed.
- The observed frontend parser logs frames without a channel and does not pass them to its handler in [events.ts](../../../seltra-web/frontend/lib/core/events.ts). This strongly indicates an event-framing/adapter mismatch, but the exact causal relationship to the absent generated response is not proven. No fix was applied.
- Run 7 is a failed attempt. Run 8 was not started because the recovery plan requires stopping after a failed run and diagnosing the first divergence. Full data is in [run-7.json](./run-7.json). The screenshot was captured inline only; no screenshot file was saved.

## Browser verification and limitations

- The prompt was submitted through the integrated-browser UI. No API/script was used to perform the journey.
- Run 1's integrated-browser screenshot was captured inline, but `screenshotPage` has no file-save destination; no screenshot was captured for Run 2.
- Session WebM recordings show the visible blocked state; the Run 2 recording and script are `step-2-run-2-prewarm-404.webm` and `step-2-run-2-prewarm-404.mjs`.
- The Run 5 recording and its script are `beeju-run-5.webm` and `beeju-run-5-recording.mjs` in session storage.
- Desktop/mobile preview checks, service/catalog checks, console cleanup, and a genuine idle state could not be reached.
- The configured model IDs are recorded in [run-1.json](./run-1.json) and [run-2.json](./run-2.json); actual request routes and credit deltas were **NOT MEASURED**.

## Performance and decision

Step 2 is **FAIL** after Run 7: Core `create-app` succeeded, but the Core event stream did not yield visible progress, and no app-specific output, preview, or idle state was reached. Step 1 still has no completed baseline, so the performance comparison is **NOT MEASURED**. Run 7's project and run are retained. Do not start Run 8 until the event-framing divergence is diagnosed and addressed.

## Direct Core integration change

Run 4 used the temporary Backend RPC proxy. The captured evidence shows
`create-app` returned HTTP 200, but did not include its response body; the
frontend warning had no `appId` or `chatId`, and no actor subscription or
dispatch followed. v5-core's `create-app` contract returns `{ app, chatId }`,
and the frontend requires positive numeric IDs. Without the body, the precise
failure cannot be narrowed to the response shape versus an earlier RPC error.

The current source now sends builder RPCs directly from the frontend to
`NEXT_PUBLIC_CORE_URL/api/rpc/{channel}` using the Backend-issued Core token and
runtime-session ID. The Backend remains responsible for authenticated session
issuance, tenant/run/event persistence, tickets, and business logic. The
unsupported workspace-prewarm and builder-intent HTTP calls, plus the separate
post-acceptance `run-app` prewarm RPC, have been removed. The empty-event UI
fallback now reports a direct Core connection/wait only while the run is
active. A failed dispatch or a failed run found by snapshot/restore clears the
structured run ID and renders the existing error/retry UI instead of leaving
the progress fallback on screen. Failure events now retain the sanitized
client error code/status/message, and an invalid `create-app` result logs only
its keys and field types for diagnosis. Run 5 exercised this direct path: Core
returned the template Git staging error before the `create-app` result could
supply app/chat IDs.

Gate 2 remains **BLOCKED** pending a focused Core-side diagnosis and fix.
Frontend typecheck, Backend compilation, the focused builder app-state-sync
test, and dashboard lint passed before Run 5 (lint reported existing warnings
only); a direct-Core RPC CORS preflight returned HTTP 204 with the configured
frontend origin. The unrelated `builder-not-found` test currently fails
because its Prisma mock defines `tenant.findFirst` while the service calls
`tenant.findUnique`; that fixture was not changed. Run 4 and Run 5 test data
remain untouched.

At the owner's request, the local Frontend, Backend, and Core services were
restarted. The Frontend returned HTTP 200, the unauthenticated Backend credits
endpoint returned the expected HTTP 401, and the Core gateway root returned
HTTP 302. Run 5 was submitted once after the owner authorized a fresh test.
The services remain running and the browser remains on the retryable error;
Retry was not clicked.
