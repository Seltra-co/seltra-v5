# Step 2 shakedown report, 2026-11-21 (evening)

Status: **no counted gate run has been made.** Two non-gate shakedown runs were used to look at the new left-pane UI and to find defects before freezing. Nothing is committed in either repo. The second shakedown run was still building when this was written (see "Run B").

## Method
Claude in Chrome on `http://localhost:3000/dashboard`, Build mode, canonical BeeJu prompt, first option on every questionnaire. Stack: `SELTRA_BACKEND_SCRIPT=start npm run web:dev` (Backend `node dist/main`, no watcher).

## Run A (first shakedown) and what it showed
Project `0ddfc777-8398-4806-8c07-55a8329d3d03`, run `e6eebd3e-d724-4eac-9ef3-bf474b4922d9`, Core dir `C:\sw\40310c6c5b08-40afae746ff60a9e7f4d` (Core dir removed by exact path; the project itself was deleted by the owner in the UI).

| # | Finding | Evidence | Cause | Status |
|---|---|---|---|---|
| 1 | Preview pane shows the browser's failed-frame icon | App dev server 200; proxy answered with `content-security-policy: frame-ancestors 'self' http://localhost:8080` | Tenant runtime launcher (`v5-core/server/src/tenant_runtime_supervisor.ts`) did not pass `WEB_RUNTIME_FRAME_ANCESTORS`, so the preview proxy worker used its default (Core origin only) and the dashboard origin (`:3000`) was refused | **Fixed**, test `server/src/tenant_runtime_env.test.ts` (2 pass). Needs a look in a real run (Run B) |
| 2 | Backend 409 `File-write evidence is invalid`, 8 times 23:09 to 23:14, whole event batches dropped | Backend log | Dashboard persisted an unverified `file.written` (no `bytes`/`sha256`) from the `telemetry:event` frame; Backend requires both | **Fixed** in `frontend/app/(dashboard)/dashboard/page.tsx` (the verified copy from `agent-tool:file-written` is kept). No 409 seen in Run B so far (52 batches accepted at 23:44) |
| 3 | `asset.failed` / 503 `Stock image sourcing failed. Unsplash search returned HTTP 404` (2x) | Backend log | Sentence-length queries return no results from Unsplash | **Fixed**: `backend/src/builder/stock-image.ts` retries with a short keyword query. Test added (`stock-image.test.ts`, 3 pass) |
| 4 | Raw rows `agent-tool:run-activity`, `agent-tool:todos-update`, `run.heartbeat` with stuck spinners | Left pane | `coreFrameActivity` used the channel name as the label when the payload had no `toolName`; heartbeat events were listed in the timeline | **Fixed**: `frontend/lib/core/core-activity.ts` ignores `agent-tool:*` frames without a tool name; `RunActivityPanel.tsx` hides `run.heartbeat`. Tests extended (`core-activity.test.mjs`, all pass) |
| 5 | Radio indicator looked oval on two-line options | Screenshot | Flex shrink | **Fixed** (`shrink-0`) in `CoreAgentMessage.tsx`. Later screenshots looked round; low confidence this was ever a real defect |
| 6 | `Maximum update depth exceeded` in the browser console (dev warning), in bursts | Console; dev overlay stack: `socket.onmessage` -> `DashboardPage.useEffect [as onFrameReceived]` -> `dispatchSetState` | Per-frame state updates in the Core frame handler during bursts of frames; not tied to a single effect | **Open.** Dev-only warning, does not stop the build. Needs profiling; do not guess in `page.tsx` |
| 7 | Backend run-event batch POSTs take 5 to 18 s | Backend log latencies | Likely remote (staging Neon) latency | **Open**, not a code fix. Gate-timing risk |
| 8 | Image provider `/v1/images/generations` 502 | Backend log (Run B too, 23:34:59 and 23:35:53) | Transient provider error, same as run 10 | Not a code defect here; UI now says "N generation attempts failed; this does not mark the run failed" |
| 9 | Duplicate "Your answers" / repeated opening sentence | Page text | Only visible with the Activity disclosure expanded / in extracted text | Not treated as a defect |

A stray second browser tab ("Untitled", empty URL) appeared once during Run A and vanished. Not opened by me; cause unknown.

## Run B (validation of the fixes)
Project `401b5979-4f26-4428-9709-77c68d4e7afe`, run `1a393524-0d9a-4cb9-85a9-e9a82b1e9ef3`, Core dir `C:\sw\d346d0937104-71ae261d3f2fab78aa00`. Started 23:31.
- Questionnaire answered (5 questions, first option each), plan approved automatically by Build mode, build started.
- At 23:44: 52 run-event batches accepted, **zero 409s**, builder agent 99 events, writing page files. Backend failed requests: one 404 (stale tenant id of the deleted project, from the browser), two image-provider 502s.
- **Not yet observed:** build completion, preview rendering, final-card UI. Do not claim the preview fix works until this is seen.

## Code changed (uncommitted)
- `seltra-web/v5-core/server/src/tenant_runtime_supervisor.ts` (allowlist + `export runtimeEnvironment`), new `server/src/tenant_runtime_env.test.ts`
- `seltra-web/backend/src/builder/stock-image.ts`, `backend/src/__tests__/stock-image.test.ts`
- `seltra-web/frontend/app/(dashboard)/dashboard/page.tsx` (telemetry `file.written` removal)
- `seltra-web/frontend/lib/core/core-activity.ts` + `core-activity.test.mjs`
- `seltra-web/frontend/components/dashboard/RunActivityPanel.tsx`, `CoreAgentMessage.tsx`
Checks: frontend `tsc --noEmit` clean; frontend activity/tool-presentation tests 9/9; stock-image 3/3; supervisor env 2/2. The v5-core server test needs a temporary vitest config (the repo runner does not include `server/`); the temp file was deleted.

## Notes for the next session
- Any code change after a counted run starts invalidates it. Run B is a validation run, not a gate.
- Backend was rebuilt (`npm run build` in `seltra-web/backend`) at 23:22; Core rebuilt at 23:23 by `web:dev`.
- Free tier allows one store; deleting a store uses a native confirm dialog the owner clicks.

## Update 2026-11-22: Run B outcome and Run C (preview now renders)

**Run B (project `401b5979-...`, run `1a393524-...`)** did not finish cleanly. The browser session expired overnight (one 401 `Invalid Bearer` on a run-event batch at 23:45:51) and the machine appeared to sleep; the run ended `Checkpoint preserved, LEASE_EXPIRED, lease 900s` and the preview was a blank frame. Re-signing in needs an emailed one-time code, so a gate run must start with a fresh sign-in.

**Why the preview stayed blank after the first fix.** Four independent causes, found one at a time by probing the proxy, the gateway and a top-level tab (all in `v5-core`, uncommitted):
1. The tenant runtime did not receive `WEB_RUNTIME_FRAME_ANCESTORS`, so the preview proxy's CSP allowed only `http://localhost:8080`. First attempt (pass-through only) did not help because the Core server's own env carries only `GATEWAY_ALLOWED_ORIGINS`; the supervisor now derives the list from it. Verified: proxy header is `frame-ancestors 'self' http://localhost:8080 http://localhost:3000`.
2. `validatePreviewAccess` returned local claims for tenant labels in dev, so the gateway answered `PREVIEW_NOT_FOUND` even with a valid token. Verified by opening the preview URL in its own tab (JSON `PREVIEW_NOT_FOUND`), and by the same tab rendering the app after the fix.
3. The gateway forwarded `Host: ws-<key>-app-N.localhost`, which the app proxy rejects with 421; it now forwards the hostname the runtime reports (`app-<id>.localhost:<port>`).
4. Iframe-specific: the preview session cookie was `SameSite=Lax`, which a cross-site frame (dashboard `:3000` vs `ws-...localhost:8080`) does not store; the follow-up request then got the token-required page, whose `frame-ancestors` allowed only `:8080`. Cookie is now `SameSite=None; Secure`, that page lists all allowed origins, and the 302 drops `X-Frame-Options`. This fourth cause is inferred from behaviour (top-level load worked, framed load did not); it was confirmed in practice by the preview rendering in the pane after the change.

**Run C (fresh project, started 09:47 on 2026-11-22, run `28890b8b-0b54-49bb-98d8-a109f50b112b`, Core dir `C:\sw\c840ad7bce63-af5163c9d07336c3d408`).**
- Build completed; about 141 builder events; 0 x 409, 0 x 401; Backend failures were two transient image-provider 502s and one stale-tenant 404 from the browser.
- Dependency install and the dev server came up at the very end of the build turn (dev server about 10:04), so the right pane says "Your app preview will appear here when it is ready" until then.
- Opened as a top-level tab, the app rendered fully (BeeJu header, hero, Services, How it works, Contact, Sign in, generated imagery).
- After restarting with the cookie/CSP fix and reopening the project, **the preview rendered inside the dashboard's right pane** (BeeJu homepage). This is shakedown evidence, not a counted gate.
- Not done on Run C: route/mobile/console validation of the preview, evidence file, cleanup.

**Reopen behaviour (owner's requirement: reopening must only start the dev server).** Checked three times on Run C. Core runtime log after reopening: `pnpm install` (2.4 s, reusing node_modules), dev server, proxy; no model requests, no file writes; Backend touched only the existing run id, no new run. The one defect: the dashboard showed "Working" for a restored run whose stored state was non-terminal (its final events were interrupted by a stack restart at ~10:07). Fix: runs silent for more than 3 minutes are restored as interrupted (`lib/builder/run-silence.ts`, 4 tests). After a manual Stop, restart and reopen: no "Working", preview rendered, only the dev server started. The restored thread still shows the "Build stopped / Retry" card (Retry is a user action, never automatic).

**Added to Open:** the agent's final summary said no build or browser-QA tool was available in the session; "Setup questions 0 of 4 answered" showed briefly after all answers were submitted.
