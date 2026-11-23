# Agent activity UI restructure: report (spec: `seltra-v5-agent-activity-ui.md`)

Date: 2026-11-22. Nothing is committed. `docs/Image evidence` was empty, so no reference screenshots were available; the audit used the activity-panel screenshots from Runs A to C.

## Stage A: audit (what was noisy and why)
Components inspected: `components/dashboard/RunActivityPanel.tsx` (152 lines, one "Activity" disclosure holding everything), `CoreAgentMessage.tsx` (thread blocks), `AgentOrbit.tsx`, `lib/run-activity/model.ts`, `tool-presentation.mjs`, `lib/core/core-activity.ts`, the thread render in `app/(dashboard)/dashboard/page.tsx`.

Event types seen in real runs (persisted run events): `run.started`, `phase.changed`, `questionnaire.requested/answered/skipped`, `blueprint.ready`, `blueprint.approved`, `run.waiting_for_user`, `step.progress` (plan todos with stable ids), `tool.started/finished`, `file.written`, `edit.retry/failed`, `image.generation`, `asset.updated/generated/failed`, `assets.planned`, `preview.restoring/ready/failed`, `terminal.output`, `build.result`, `browser.qa`, `run.heartbeat`, `run.worker.completed`, `run.completed`, `run.failed`, `run.interrupted`.

Sources of noise: generic "Using a tool / Working" orbit with a timer; "Syncing N updates"; phase list tagged with agent names; the plan rendered twice (plus a third list in the message); 16 infrastructure steps ("Preparing workspace": prompt received, WS subscribed, dispatch requested...); per-slot image rows and attempt counts; up to 55 raw tool rows and 50 raw events; "Builder agent N recorded events" cards and "Agent lanes"; tool calls rendered a second time in the agent message, plus "Thought" lines and per-step narration; a duplicate "Your answers" block; edit-failure rows.

Findings that shaped the design: the recorded `phase` field is not reliable (real run: `preparing>planning>understand>preparing>analyze>preparing>analyze>preparing>build>verify>verifying>verify`), so phases are derived from evidence instead. Events are already ordered and de-duplicated by `mergeRunRecords` (eventKey, else runId:seq).

## Stage B/C: design and implementation
New `lib/run-activity/merchant-view.ts` (pure, no imports, 13 tests):
- **Phases**: Understanding, Planning, Preparing, Building, Refining, Testing, Ready; derived monotonically from evidence: any events (understanding); `blueprint.ready`/plan/blueprint tool (planning); `blueprint.approved` or any write (preparing); first write/edit or a plan step started after approval (building); `improve`/`polish` phase after build started (refining); `build.result`/`browser.qa`/verify phase after build/verification plan step started (testing); **Ready only when the run is completed AND a `preview.ready` exists and no later `preview.failed`**.
- **Gate**: approval and questions are represented as a gate state (`waiting_for_user`), planning stays current.
- **Plan**: steps keep their ids; completed stays completed unless explicitly failed; progress counts come only from step states (writes never complete a step); only the current step is prominent.
- **Grouping**: write/edit/read/image/check operations map to merchant activities (design system, catalog, checkout, accounts, forms, navigation, pages, components, assets, refining, resolving issues, checking). Generic across business types (verified with a vet clinic and a clinic-booking example in tests).
- **Images**: one grouped activity with a count ("0 of 3 ready"); attempts and failures stay technical.
- **Preview status**: not started / starting / ready / failed, from events.
- **Stopped vs running**: not "working" only when nobody is driving the run AND it has been silent 90 s.
UI: `RunActivityPanel.tsx` rebuilt (header, one current activity, quiet phase line, one plan checklist, assets line, preview line, collapsed "What Seltra did" when ready, collapsed **Technical activity** containing everything the old panel showed, unchanged). `CoreAgentMessage.tsx` + `page.tsx`: in a structured build, tool rows and "Thought" lines leave the thread, earlier narration collapses into "Agent notes", visual assets become a collapsed section, the duplicate "Your answers" block is hidden.

## Lifecycle and visibility rules (as implemented)
Always visible: headline, current activity (during understanding/planning the header already says it), phase line, plan, assets (when not the current activity), preview status, gate. Collapsed after completion: milestones ("What Seltra did") with plan. Hidden by default: all raw events, tool rows, file operations, agent lanes, infrastructure steps, image attempts, terminal output, raw events, edit failures. Nothing is deleted; the raw history is in Technical activity.

## Duplicates and ordering
Same events never render twice in the main view (single plan, tool calls only in Technical, one answers location). Event identity is eventKey/seq (existing). The view sorts by seq and phases never move backward (tested by replaying prefixes of a noisy sequence). Parallel work (images) is a single secondary line or the current activity, never a competing card.

## Test scenarios run (real browser, Claude in Chrome, vet-clinic booking prompt, Build mode, 2026-11-22 12:12)
Done: new project through understanding; questionnaire (5 questions); plan and approval gate; workspace preparation; many file operations; images in parallel (3 assets, one provider 502); two agents active (builder/supervisor) shown only in Technical; Testing phase and preview rendering in the iframe; Technical activity expand/collapse. Not done on a live run: error-and-retry flow (a failed edit did occur and shows only in Technical), a merchant edit after ready, browser reconnect during a build, mobile layout, and the **Ready** state (see limitation 1).

## Defects found and fixed during the live test
1. Pause icon (stopped) shown while a run was still starting: now uses silence, not the page's `active` flag.
2. Current-activity line repeated the header in Understanding/Planning: now omitted.
3. Image generation shown twice (current activity and a separate line): count now lives in the single activity.
4. Plan steps cut mid-parenthesis: titles shortened at `(`.
5. Showed Preparing after the agent had started plan step 1: building now also starts when a plan step is started after approval.
6. Frozen elapsed timer and "Step 1 of 8" while Testing: timer only while driven, step label only while Building.
7. Stale "Understanding the existing project" while Testing: only testing activities are shown there.

## Known limitations and open items
1. **Ready cannot be reached today (Core gap, not UI).** The Backend completion gate needs `build.result` (exit 0), a clean `browser.qa` with screenshot, a verified manifest, persisted file rows and `preview.ready` (see `completionFailures` in `backend/src/build/run.service.ts`). v5-core emits no `agent-tool:file-written` channel at all (only `todos-update`, `run-activity`, `problems-update`), and the agent reported "No build or browser-QA tool was available". As a result: no file-manifest rows, so completion always fails; plan steps never complete (the dashboard only completes a step on verified file-write evidence, the last step also on build and QA evidence), so the plan stays "0 of 8 done" for the whole build and the run stays at Testing. The new UI correctly refuses to say Ready. This belongs to the Core recovery work.
2. The user's prompt appears twice in the thread (the page re-posts it after the questionnaire); pre-existing, left alone.
3. Backend run-event POSTs took 20 to 24 s at times (staging DB latency); the panel can trail real progress.
4. A 401 `Invalid Bearer` hit one `events/batch` mid-run (long run, token expiry); 4xx is deliberately not retried, so that batch was lost.
5. Dev-only "Maximum update depth exceeded" console warning still appears in bursts (open since the shakedown).
6. Auto-approval did not fire after a hot reload mid-run; I did not need to click Continue (approval completed on its own after a delay).
7. Hot-reload edits during a run can reset page state; do not edit frontend files while a gate run is going.

## Files
Created: `lib/run-activity/merchant-view.ts`, `merchant-view.test.mjs`. Modified: `components/dashboard/RunActivityPanel.tsx`, `CoreAgentMessage.tsx`, `app/(dashboard)/dashboard/page.tsx`. Checks: frontend `tsc --noEmit` clean, 84 node tests pass (13 new), eslint no errors on changed files.
