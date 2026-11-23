# SELTRA V5 — BUILD EXPERIENCE, STREAMING & RELIABILITY (FINAL SPEC)

> **Audience:** GitHub Copilot (agent mode) working inside the Seltra v5 repo.
> **Goal:** Implement everything below once, correctly, with tests. No partial work, no placeholder code, no "TODO later" in shipped paths.
> **Reference product:** Lovable's workspace/streaming behaviour. We are matching the *feel and honesty* of that experience, with Seltra branding, for commerce. Image refereces: C:\Users\Jenny\Desktop\P.O.WILLIAM\Software Engineering\2026\engineering-at-seltra\seltra-v5\image-context
> **Companion doc:** `SELTRA_V5_BUILDER_FINAL_FIX.md` covers Builder determinism (import validation, manifest-first generation, failure fingerprints). Do **not** duplicate or contradict it. Where this spec says "failure fingerprint" or "repair", reuse that mechanism.

---

## 0. RULES OF ENGAGEMENT (READ FIRST)

1. **Inspect before writing.** Before changing anything, read the repo and produce a short `docs/v5-build-experience-audit.md` listing: where the chat stream is produced, where runs/agents are orchestrated, where the sandbox/workspace lives, where credits/tokens are tracked today, where auth/session is handled, and what DB tables already exist. Build on what exists. **Do not rewrite working systems.**
2. **Root-cause fixes only.** No layered workarounds. If a symptom has a structural cause, fix the cause.
3. **Lean and deterministic.** Prefer deterministic code over LLM calls for anything the system can know for certain (progress, file counts, error classification, credit math, labels). LLMs are for generation, planning, and critique only.
4. **No silent failures.** Every failure path must log with enough context (run id, phase, agent, file, truncated preview) and surface a correct state to the user.
5. **Everything is env-driven and feature-flagged.** New behaviour ships behind flags (defaults ON in dev) so it can be disabled without a deploy.
6. **Migrations must be additive and reversible.** No destructive changes to existing tables.
7. **Write tests with the code.** Each section has acceptance criteria. A section is not done until its tests pass.
8. **Work in this order** (Section 12). Commit per phase with clear messages. After each phase run typecheck, lint, and tests.
9. **If something in this spec conflicts with the actual repo,** pick the safest option, document the decision in the audit file, and continue. Do not stop to ask unless it is a data-loss risk.
10. **Generated stores must never contain fabricated social proof** (fake reviews, ratings, review counts, testimonials). This is a standing product constraint; add it to the Verify phase checks.

---

## 1. WHAT'S BROKEN TODAY (OBSERVED ON THE "TAKUMI GH" BUILD)

| # | Observation | Required outcome |
|---|---|---|
| 1 | Low network / disconnection breaks the experience | Stream resumes automatically; build is unaffected by client connectivity |
| 2 | Sign-out or browser reload mid-build | Build keeps running server-side; on return the user is re-attached to the live run |
| 3 | User stops a build, then wants to continue | Stopped builds are checkpointed and resumable from where they stopped |
| 4 | UI shows only "Moulding… / Polishing…" with a blank preview; user can't tell if errors are being fixed or if anything is happening | Honest, real-time, event-backed progress incl. visible repairs and stall detection |
| 5 | Unknown whether multiple projects are safe | Proven isolation across projects/workspaces, concurrency-safe creation and runs |
| 6 | No visibility of credit usage | Real-time subtle credit alerts, graceful exhaustion with the Core modal, DB-resettable credits |
| 7 | No completion signal | A tasteful "done" tone + preview reveal |
| 8 | Apps are built in the workspace but not written to the DB | Workspace files are durably persisted and restorable |

Also seen in the Takumi run (fix these too):
- An **internal tool failure** (`write_experiment_artifacts failed`) is rendered to the user as a red error card even though the run continued. Internal/non-fatal tool failures must **not** be shown as user-facing errors (log + count them; only surface if they affect the outcome).
- Step cards are labelled generically ("Working", "Writing a file") with no detail. Replace with meaningful, event-derived labels (file paths, counts).

---

## 2. ARCHITECTURE PRINCIPLES

**Supervisor → Multi-agents → Output.**
A single durable **Run** is owned by the server. The browser is only a *viewer* of the run's event log. Nothing about a run depends on a browser connection being alive.

```
Client (viewer)  ⇄  SSE/stream (resumable, seq-numbered)  ⇄  Run event log (DB)
                                                                  ▲
                         Supervisor ─► Agents (phase-tagged) ─────┘ emits events
                                │
                        Sandbox workspace ─► write-through ─► DB/object storage
```

Key invariants:
1. **Server owns the run.** Disconnects, reloads, sign-outs never cancel it.
2. **Event log is the source of truth for the UI.** The chat stream is a replayable projection of persisted events.
3. **Checkpoint at every phase boundary and every file-write batch.** Resume = replay checkpoint, not restart.
4. **Workspace is a cache; the DB is the record.** The sandbox can vanish and the project must be fully restorable.
5. **Status is derived from facts, never invented.** A label may be playful ("Moulding…") but must sit on top of a real, specific sub-status.

---

## 3. RUN LIFECYCLE & RESILIENCE (Obs 1, 2, 3)

### 3.1 Run state machine
States: `queued → running → waiting_for_user → running → … → completed`
Side states: `stopping → stopped`, `interrupted`, `failed`, `paused_no_credits`.

- `waiting_for_user`: questionnaire phase (see 7.3).
- `stopped`: user pressed stop; cooperative cancel, state fully checkpointed.
- `interrupted`: worker died / lease expired / server restart. Auto-detected (3.4).
- `paused_no_credits`: credits exhausted mid-run (Section 9). Resumable after top-up/reset.
- `failed`: unrecoverable after bounded repairs. Never infinite loops (reuse existing circuit-breaker/failure-fingerprint logic).

Persist: `runs(id, project_id, workspace_id, user_id, state, phase, started_at, ended_at, last_event_seq, last_heartbeat_at, lease_owner, checkpoint jsonb, error jsonb, idempotency_key)`.

### 3.2 Event log + resumable stream
- Table `run_events(run_id, seq bigint, ts, type, phase, agent, payload jsonb)` with `(run_id, seq)` unique. `seq` is monotonic per run.
- Stream endpoint (SSE preferred; use whatever the repo already uses if it is equivalent) supports **`Last-Event-ID` / `?after=<seq>`**: the server replays missed events, then tails live.
- Server sends a **heartbeat** event every ~10s (not persisted) so clients can detect dead connections.
- Events are batched/coalesced where noisy (e.g. token deltas) but **state-bearing events are always persisted**.

### 3.3 Client resilience (Obs 1)
- Detect offline via `navigator.onLine` + `online/offline` events **and** missed heartbeats (>25s).
- UI: subtle top banner "Connection lost — your build keeps running. Reconnecting…" (no alarming red). On reconnect: banner clears, stream resumes from `last_seq`, no duplicated or missing cards.
- Reconnect with **exponential backoff + jitter** (1s → 2s → 4s … cap 15s), reset on success.
- Every user action that starts work (send prompt, continue, stop) uses an **idempotency key** so retries over bad networks never double-start a run.
- If the stream cannot resume (log pruned), fall back to `GET /runs/:id/snapshot` (full current state), then tail.

### 3.4 Sign-out, reload, session expiry (Obs 2)
- Runs are bound to `project_id/workspace_id`, **not** to the browser session. Sign-out does not cancel runs.
- On load of `/dashboard` (or project view): query "active run for this project". If one exists in `running | waiting_for_user | stopping | paused_no_credits`, **auto-attach** and replay events so the UI looks exactly as if the user never left.
- If the auth token expires mid-stream: stream closes with `auth_expired`; client silently refreshes, and if refresh fails routes to sign-in with a `returnTo` of the project. After sign-in, auto-attach.
- A reload must never show an empty/new-looking chat for a project that has history. Hydrate chat from persisted events + messages.

### 3.5 Stop & Continue (Obs 3)
- **Stop**: sets `stopping`; agents check a cancel flag between tool calls/file writes; finish the current atomic write; flush workspace to DB; write checkpoint; state `stopped`. Emit `run.stopped` with a summary ("14 of 22 files written").
- **Continue**: new **run** linked to the previous one (`resumes_run_id`) that loads checkpoint + current persisted workspace manifest, **re-reviews what exists**, and continues the unfinished plan items only (existing "Your project is saved → Continue building" card is the entry point; keep it, make it real). Never regenerate completed, validated files.
- Same Continue path serves `interrupted` and `paused_no_credits`.
- The composer must clearly reflect state: Stop button while running; after stop, a primary "Continue building" action.

### 3.6 Orphan/lease handling
- Worker holds a lease renewed every ~5s (`lease_owner`, `last_heartbeat_at`). A reaper marks runs `interrupted` when the lease is stale (>30s), emitting `run.interrupted`. UI then shows Continue.
- On server boot, any run left in `running` with a stale lease is reaped.

**Acceptance**
- Kill the worker mid-build → within ~30s the UI shows interrupted + Continue; Continue finishes without regenerating completed files.
- Throttle network to offline for 60s mid-build → banner shows, no errors, stream resumes with no duplicate/missing events.
- Sign out mid-build, sign back in → auto-attached to live run.
- Hard reload mid-build → identical chat/phase state restored.
- Stop at file N, Continue → resumes at file N+1.
- Double-click Send / retry on flaky network → exactly one run.

---

## 4. HONEST BUILD PROGRESS (Obs 4)

The user must always know: **what is happening, whether it's healthy, and whether anything is being fixed.**

### 4.1 Event taxonomy (typed, shared between server and client)
```ts
type RunEvent =
  | { type: 'run.started' | 'run.completed' | 'run.stopped' | 'run.interrupted' | 'run.failed' }
  | { type: 'phase.started' | 'phase.completed'; phase: Phase }
  | { type: 'step.started' | 'step.updated' | 'step.completed'; phase: Phase; stepId: string; label: string; detail?: string }
  | { type: 'plan.manifest'; files: { path: string; purpose: string }[] }       // total known up front
  | { type: 'file.writing' | 'file.written'; path: string; index: number; total: number }
  | { type: 'asset.generating' | 'asset.ready'; assetId: string; kind: 'generated' | 'stock' | 'merchant'; url?: string }
  | { type: 'issue.detected'; issueId: string; class: IssueClass; summary: string }
  | { type: 'repair.started'; issueId: string; attempt: number; maxAttempts: number }
  | { type: 'repair.succeeded' | 'repair.failed'; issueId: string; attempt: number }
  | { type: 'preview.status'; stage: PreviewStage }
  | { type: 'questionnaire.requested'; questions: Question[] }
  | { type: 'questionnaire.answered'; answers: Answer[] }
  | { type: 'credits.updated'; balance: number; used: number; delta: number }
  | { type: 'credits.low' | 'credits.exhausted' }
  | { type: 'verify.result'; checks: { id: string; label: string; ok: boolean; note?: string }[] }
  | { type: 'internal.warning'; code: string };   // logged + counted, NOT rendered as an error card
```

### 4.2 Real progress, not vibes
- Generation is **manifest-first** (see companion doc): once `plan.manifest` is emitted, the UI knows the total file count. Show a real progress element: "Writing files · 14 of 22".
- Each "Writing a file" card shows the **file path** (e.g. `app/menu/page.tsx`) and flips to a check on `file.written`.
- Generic "Working" cards are removed. Every step has a specific label (see Section 6).

### 4.3 Visible repairs
- When an issue is detected (compile error, missing import, runtime error, visual defect), show an inline, calm card: **"Fixing: Missing import in Home.module.css"** with attempt `1/3`, then ✓ **Fixed** or a clear escalation. Counts feed a small "Build health" line: *"0 issues"* / *"2 found · 2 fixed"*.
- Issue classes and repair routing reuse the deterministic classifier from the Builder fix (compiler/import errors never go to a web-research agent).
- If repairs exhaust → `run.failed` with a human-readable reason and a **Continue / Retry from checkpoint** action. No infinite loops.

### 4.4 Preview panel is never blank without explanation
`preview.status` stages: `preparing_workspace → installing_dependencies → compiling → starting_server → first_render → ready | error`. While not ready, show the **animated Seltra mark** (see 7.4) with the current stage text ("Installing dependencies…"). Never an unexplained empty pane.

### 4.5 Stall detection
- If no state-bearing event for **20s**: show "Still working on *<current step>*…" (derived from last step).
- At **90s**: show a diagnostic line ("Waiting on model response · agent: Builder") and log server-side with run id.
- At a hard timeout per step: classify, repair or fail through the normal path. No silent hangs.

### 4.6 Internal failures stay internal
- `internal.warning` events (e.g. non-critical artifact-write tool failures) are logged and counted; they are **not** rendered as red cards. Only failures that change the outcome become `issue.detected`.

**Acceptance**
- During a build, at any moment the UI answers: current phase, current step, files done/total, issues found/fixed.
- Inject a missing-import error → UI shows "Fixing…" then "Fixed"; build completes.
- Inject a hung model call → "Still working…" at 20s, diagnostic at 90s, step timeout → repair/fail path.
- No generic "Working" cards remain. No red cards for internal warnings.

---

## 5. PERSIST THE WORKSPACE TO THE DB (Obs 8)

Apps are currently only in the sandbox workspace. Make the DB the system of record.

### 5.1 Data model (additive)
- `project_files(project_id, path, content_hash, size, mime, storage_ref | inline_content, updated_at, last_run_id)` — PK `(project_id, path)`.
- `project_snapshots(id, project_id, run_id, label, manifest jsonb /* path→hash */, created_at, kind /* 'auto'|'phase'|'final'|'stopped' */)`.
- Content-addressed blobs: small text files inline (or in a `file_blobs(hash, content)` table); large/binary assets in the existing object storage (whatever the repo uses) referenced by `storage_ref`. Deduplicate by hash.

### 5.2 Write-through
- After every successful file-write batch in the sandbox, upsert changed files (path + hash + content/ref) to the DB **in the same flow** (not a later best-effort job). If DB write fails, retry with backoff and emit `internal.warning`; the run must not report `completed` until the final snapshot is durable.
- Take snapshots: at each phase end, on stop, on interrupt (best effort), and a `final` snapshot at completion.

### 5.3 Restore
- `restoreWorkspace(projectId, snapshotId?)`: rebuilds a clean sandbox workspace from DB (latest snapshot by default) — used by Continue, by sandbox loss, and by preview re-open.
- If the sandbox is missing/stale when attaching or opening preview, restore automatically, then run `preview.status` stages.
- Stale/dirty workspace handling must align with the Builder fix (full-workspace preflight).

### 5.4 Reads
- Project view can list files and open the latest snapshot even with no live sandbox.
- Expose `GET /projects/:id/files` and `GET /projects/:id/snapshots` (authz: project owner/workspace member only).

**Acceptance**
- Build completes → DB contains every file in the final manifest with matching hashes.
- Delete the sandbox directory → open project → workspace restores from DB → preview renders.
- Stop mid-build → DB has all files written so far; Continue picks up from them.
- Re-running unchanged writes does not create duplicate blobs.

---

## 6. THE AGENT LOOP (UI LABELS BACKED BY REAL WORK)

The loop is the heart of v5. Each phase maps to real supervisor/agent work and emits real events. **Playful verbs are allowed as the headline; the sub-lines must be factual.**

| # | Phase | Headline | Real sub-steps (emit as `step.*`) |
|---|---|---|---|
| 01 | Understand | *Thinking* | Understanding merchant intent |
| 02 | Analyze | *Analyzing* | Business type · Products · Target customer · Required functionality · Brand identity |
| 03 | Plan | *Planning* | Application architecture · Component selection · Data models · Integrations → emits `plan.manifest` |
| 04 | Build | *Composing* | Generating application · Creating components · Connecting data (files via `file.*`) |
| 05 | Inspect | *Rendering* | Running application · Checking visual output (Browser desktop 1440×1000 / mobile 390×844 + Visual Critic) |
| 06 | Improve | *Refactoring* | Fixing structural issues (driven by `issue.*` / `repair.*`) |
| 07 | Polish | *Refining* | Typography · Spacing · Responsive behaviour · UX |
| 08 | Verify | *Testing* | Routes · Interactions · Components (Cart · Checkout · Forms etc.)  → `verify.result` |

**READY state is earned, not cosmetic.** Show the final checklist only from `verify.result`, each tick backed by a real check:

```
READY
✓ App/Storefront   ✓ Products/Images   ✓ Cart   ✓ Checkout   ✓ Mobile   -> Example not definite must be based on project outcome and goal
```
- A failed check shows as a warning with the repair attempt, not a green tick.
- Add checks for: no fabricated reviews/ratings/testimonials; no broken routes; images load; product data wired to the live Seltra catalog where available.
- Phases can loop (Inspect → Improve → Inspect). The UI shows the loop honestly ("Improve · round 2").
- Phase names/labels live in one shared constants file used by server + client.

---

## 7. CHAT / WORKBENCH UI BEHAVIOUR (LOVABLE-STYLE)

### 7.1 Prompt send flow
1. On send, **session/workspace/sandbox creation happens in the background and is never shown to the user.** No "creating workspace…" noise.
2. The user's prompt (short or long) renders as a **clean chat card, collapsed/minimized by default** (long prompts clamp to ~3 lines with "Show more"). Never dump a wall of text.
3. Immediately show a **skeleton of the incoming stream** (pulsing placeholder for the agent message + first step) before any real event arrives, so the UI is never dead.
4. The agent's first message states in plain language what it is starting to do; if it needs more context it says so.

### 7.2 Workbench layout
- Initial phases (Understand → Analyze → early Plan) render in the **full-width workbench with the preview panel collapsed**.
- Preview panel **opens only when** (a) the questionnaire is ready, or (b) a build preview is available. Animate the open (smooth width transition).

### 7.3 Questionnaire phase
- When more context is needed, emit `questionnaire.requested`. Render a focused question card (one question at a time, Next / Skip all, "Other" free text).
- The **preview/panel icon becomes a glowing, slow-pulsing indicator** with the label **"Waiting for you - answer in the chat to continue"** while `state = waiting_for_user`. (Slow ~2.4s breathing glow using brand green; respects `prefers-reduced-motion` → static glow.)
- Answers are saved and **collapsed into a tidy summary card** (question → answer rows, expandable). Then the run continues automatically.
- Questionnaire state persists in the run (reload-safe).

### 7.4 Preview loading
- While the sandbox/app connects: show the **animated Seltra mark** (subtle build-up/pulse) with the current `preview.status` stage text, until `ready`. Cross-fade into the live app.
- Open Preview / device toggles stay disabled until ready.

### 7.5 Real-time generated images
- As `asset.ready` events arrive, show generated/selected images **live in the chat stream** (thumbnail grid, lazy-loaded, with skeletons for `asset.generating`). Clicking opens a lightbox.

### 7.6 Scroll & polish
- Branded, slim custom scrollbar on the agent message pane (thumb in muted brand green, transparent track, no arrows). Must not distract.
- **Top fade:** content scrolling under the top bar fades smoothly (CSS `mask-image: linear-gradient(to bottom, transparent 0, #000 28px)` on the scroll container; equivalent bottom fade above the composer).
- Smart autoscroll: stick to bottom only if the user is at/near bottom; show a "↓ New activity" pill otherwise.
- Cards animate in (opacity/translate, ≤200ms). Respect `prefers-reduced-motion`.
- No layout shift when cards complete (reserve heights; swap spinner → check in place).

### 7.7 Completion
- On `run.completed`: play the completion tone (Section 10), reveal/refresh the preview with a smooth transition, show the READY checklist and a "Open Preview" primary action.

**Acceptance**
- Sending a very long prompt shows a minimized card + skeleton within one frame of send; no workspace plumbing visible.
- Preview is collapsed until questionnaire/preview-ready; opens smoothly.
- "Waiting for you…" glow appears only in `waiting_for_user`.
- Reload during questionnaire restores the same question and any entered answers.
- Scrollbar + top fade present and smooth in the chat pane.

---

## 8. MODELS & ROUTING (SUPERVISOR → MULTI-AGENTS → OUTPUT)

Keep everything env-driven. Do **not** hardcode model IDs. Current roles (from `.env`; values may change — only read via config):

```dotenv
AI_PROVIDER=cloudflare
AI_MODEL_DEFAULT=...     # primary builder (build/default)
AI_MODEL_REASONING=...   # hard planning / debugging
AI_MODEL_FAST=...        # cheap high-volume calls
AI_MODEL_VISION=...      # multimodal: visual critic / browser inspection
AI_MODEL_IMAGE=...       # image generation

```

### 8.1 Role → agent routing (single `modelFor(role)` resolver)
| Role | Used by |
|---|---|
| `reasoning` | Supervisor planning, architecture, hard debugging/repair escalation |
| `default` (build) | Builder/coder agents, component + page generation |
| `fast` | Classification, label/summary text, cheap checks, query rewriting, copy micro-tasks |
| `vision` | Browser screenshot inspection, Visual Critic |
| `image` | Image generation |

- One resolver, one place. Every model call goes through a wrapper that: applies the role's model, **meters tokens** (Section 9), enforces token ceilings, attaches `run_id/phase/agent` for logging, and retries/falls back per role (configurable fallback model per role via env, optional).
- Token ceilings `MODEL_MAX_TOKENS_PER_RUN` / `_PER_WORKSPACE` are **hard safety ceilings** (abuse/loop protection), separate from user **credits**. Hitting a ceiling pauses the run cleanly (`failed` with reason `token_ceiling`, checkpointed, resumable by an admin override), never a crash.
- Budget each `maxTokens` generously for codegen; truncated JSON must be detected (finish_reason) and handled with a repair pass, never parsed blindly.

### 8.2 Image sourcing policy (per use case, in `packages/agents` asset agent)
Decide per image slot, in this priority:
1. **Merchant-provided / live catalog images** — always first when they exist.
2. **Stock photography via Unsplash** (web search/API) — for generic real-world photography (food, landscapes, interiors, lifestyle) where a *real photo* fits. Follow Unsplash API terms: use their hotlink URLs, trigger the download endpoint on use, keep photographer attribution metadata in the asset record.
3. **Generated image (`image` role)** — for brand-specific, illustrative, abstract/pattern, hero concepts, or when no suitable stock exists.
4. **Never** fabricate product photos that imply a real product the merchant doesn't sell; label placeholders honestly in the asset record.
- Every asset gets an `assets` record (`id, project_id, kind: merchant|stock|generated, source_url, prompt, license/attribution, storage_ref, created_at`), is cached to storage (so previews don't depend on third-party availability), and emits `asset.*` events.
- Known pitfall: Cloudflare image models are strict about request format (multipart/field names). Validate the request shape against the provider's current docs, and log a truncated response preview on any non-image response. No silent fallbacks.
- Image calls are metered like any other model call.

---

## 9. CREDITS: METERING, REAL-TIME ALERTS, EXHAUSTION, RESET (Obs 6)

### 9.1 Ledger (additive)
- `workspace_credits(workspace_id PK, balance, lifetime_granted, lifetime_used, updated_at)`.
- `credit_ledger(id, workspace_id, run_id, project_id, kind /* 'grant'|'usage'|'reset'|'refund'|'adjust' */, delta, balance_after, model_role, tokens_in, tokens_out, meta jsonb, created_at)` — **append-only**; balance is derived/maintained transactionally.
- Credit cost per call = `f(tokens_in, tokens_out, model_role)` using a **config table/env of per-role weights** (so pricing can change without code changes). Round deterministically; minimum charge per call configurable.

### 9.2 Metering flow
- **Reserve → commit** around each model call: pre-check balance ≥ minimum; after the call, commit actual usage (refund unused reservation). All in a DB transaction with row lock on `workspace_credits` (no double-spend across concurrent runs).
- Emit `credits.updated` after each commit (coalesce to ≤1 per second per workspace).

### 9.3 UI
- Subtle, non-blocking alerts: a small credit meter/chip near the composer, and an unobtrusive toast on meaningful change ("−12 credits · 188 left"; throttle to avoid spam — e.g. at phase end, not every call).
- `credits.low` at configurable threshold (default ≤20% of last grant or ≤N credits): gentle amber nudge with "Add credits".
- Shown **per workspace**, updated live via the same event stream/SSE channel (a workspace-level channel for when no run is active).

### 9.4 Exhaustion
- On `credits.exhausted`: the current atomic step finishes if already paid for; run checkpoints → `paused_no_credits`; UI shows the **existing Core out-of-credits/upgrade modal** (reuse the Core's modal; do not invent a new one). Copy: calm, states the build is saved and will resume.
- After credits are added (top-up or admin reset), **Continue building** resumes from checkpoint (also auto-offer on modal close when balance > 0).

### 9.5 Admin reset (DB-controlled)
- SQL function / script: `credits_reset(workspace_id, amount, reason)` writes a `reset`/`grant` ledger row and updates balance atomically.
- CLI: `pnpm credits:reset --workspace <id> --amount <n> --reason "<text>"` and `pnpm credits:grant`.
- Optional protected admin endpoint (role-gated) calling the same function. **Everything auditable via the ledger.** Never edit balances without a ledger row.

**Acceptance**
- Running a build produces ledger rows whose sum matches `lifetime_used`; balance never goes negative.
- Two concurrent runs in one workspace cannot overspend (test with parallel calls).
- Drain credits to 0 mid-build → `paused_no_credits` + Core modal; reset via script → Continue completes the build.
- UI meter updates within ~1s of a charge; low-credit nudge appears once, not repeatedly.

---

## 10. COMPLETION TONE (Obs 7)

- Short, pleasant, non-annoying chime (~0.6–0.9s, soft, brand-appropriate). Ship as a small audio asset (`/public/sounds/build-complete.mp3` + `.ogg`) **or** synthesize with Web Audio (two-note rising tone) to avoid assets — pick the lighter, more reliable option.
- **Autoplay policy:** unlock audio on the user's first gesture (when they send the prompt), keep the `AudioContext`/element ready, play on `run.completed`.
- Play **only for live completion events**, never when replaying historical events after reload/reattach.
- If the tab is hidden: also update `document.title` ("✓ Build ready — Seltra") and fire a Notification if permission was granted.
- Add a user setting **"Sound effects"** (default ON) persisted per user; honour it everywhere.
- Never play on failure/stop. (Optional: a distinct soft cue for "needs your input".)

---

## 11. MULTI-PROJECT SAFETY (Obs 5)

Prove, don't assume. Build + test:

1. **Isolation:** each project has its own workspace id, sandbox directory/container, port allocation, and DB rows. No shared mutable globals/singletons keyed by anything but `project_id`/`run_id`. Audit module-level state in agents/sandbox/builder.
2. **Concurrency control:** at most **one active run per project** (DB-level guard: partial unique index on `(project_id) WHERE state IN ('queued','running','waiting_for_user','stopping')`); a second start returns the existing run (idempotent) instead of racing.
4. **Safe creation:** project/workspace creation is idempotent (idempotency key) and transactional; double-submit creates one project.
5. **Plan-tier hook (do NOT enforce pricing yet):** add `entitlements.maxProjects` (read from a config/plan table, default unlimited) and a single `assertCanCreateProject(workspaceId)` function that currently always passes. Pricing enforcement will plug in here later.
6. **Resource hygiene:** idle sandboxes are reaped after N minutes (restorable from DB per Section 5); ports/temp dirs cleaned on stop/complete/fail.
7. **Authorization:** every project/run/event/file endpoint verifies the caller belongs to the project's workspace.



---

## 12. IMPLEMENTATION ORDER

Do these in order; each phase must be green (typecheck + tests) before the next.

1. **Audit** → `docs/v5-build-experience-audit.md` (rules §0.1).
2. **Event model + run state machine + event log + resumable stream** (§2, §3.1–3.3, §4.1). Shared types package for events/phases.
3. **Run ownership & recovery:** lease/heartbeat/reaper, auto-attach on load, Stop/Continue, idempotency keys (§3.4–3.6).
4. **Workspace persistence & restore** (§5).
5. **Honest progress:** manifest progress, repair events, preview stages, stall detection, suppress internal warnings (§4, §6).
6. **UI/UX:** prompt card + skeleton, collapsed preview, questionnaire + glowing "Waiting for you…", animated preview loader, live images, scrollbar + fades, READY checklist (§6, §7).
7. **Credits:** ledger, metering wrapper, live UI, exhaustion modal, reset tooling (§9) — wire the model wrapper (§8.1) at the same time.
8. **Image sourcing policy + assets table** (§8.2).
9. **Completion tone + setting** (§10).
10. **Multi-project safety hardening + tests** (§11).
11. **End-to-end acceptance run** (§13) and fix everything it surfaces.

---

## 13. END-TO-END ACCEPTANCE (DEFINITION OF DONE)

Run this real scenario and record results in `docs/v5-acceptance-report.md`:

**Scenario:** Use the Takumi GH prompt (Japanese-inspired food ordering & takeout store, Accra). Then, in separate runs:

1. **Happy path:** prompt → minimized card + skeleton → workbench-only phases → questionnaire (glow + "Waiting for you…") → collapsed answers → build with live file progress and live images → verify → READY checklist → tone → preview opens. DB contains the full app. Credits ledger reconciles.
2. **Network drop** (offline 60s mid-build) → banner → silent resume, no duplicates.
3. **Reload mid-build** → identical state restored.
4. **Sign out / sign in mid-build** → auto-attached to the live run.
5. **Stop → Continue** → resumes at next file, completed files untouched.
6. **Kill worker** → interrupted → Continue → success.
7. **Injected build error** → visible "Fixing → Fixed" → success.
8. **Credits drained mid-build** → paused + Core modal → admin reset → Continue → success.
9. **Two projects at once** → no cross-contamination.
10. **Sandbox deleted** → restore from DB → preview renders.

**Done means:** all above pass; no generic "Working" cards; no red cards for internal warnings; no blank preview without a stage message; no fabricated reviews/ratings in generated stores; typecheck, lint, and all tests green; new env vars documented in `.env.example`; migrations applied cleanly on a fresh DB and on a copy of the current dev DB.

---

## 14. NEW CONFIG (ADD TO `.env.example`, ALL OPTIONAL WITH SAFE DEFAULTS)

```dotenv
# Run lifecycle
RUN_LEASE_TTL_SECONDS=30
RUN_HEARTBEAT_INTERVAL_SECONDS=5
STREAM_HEARTBEAT_SECONDS=10
STALL_NOTICE_SECONDS=20
STALL_DIAGNOSTIC_SECONDS=90
MAX_REPAIR_ATTEMPTS=3

# Concurrency / projects
MAX_CONCURRENT_RUNS_PER_WORKSPACE=2
SANDBOX_IDLE_REAP_MINUTES=20

# Credits
CREDITS_LOW_THRESHOLD_PCT=20
CREDITS_MIN_CHARGE_PER_CALL=1
CREDIT_WEIGHT_REASONING=...
CREDIT_WEIGHT_DEFAULT=...
CREDIT_WEIGHT_FAST=...
CREDIT_WEIGHT_VISION=...
CREDIT_WEIGHT_IMAGE=...

# Feature flags
FF_RESUMABLE_STREAM=true
FF_WORKSPACE_PERSISTENCE=true
FF_CREDITS_METERING=true
FF_COMPLETION_SOUND=true
```

---

## 15. ASSUMPTIONS TO CONFIRM IN THE AUDIT (document your decision for each)

- "The Core modal" = the existing out-of-credits/upgrade modal in the Seltra Core app. Reuse it.
- Streaming transport: keep whatever the repo uses today if it can support resume by sequence; otherwise SSE.
- DB/ORM/object-storage: use what the repo already uses; do not introduce new infra without necessity.
- Pricing/tier enforcement for project count is **deferred**; only the hook (§11.5) is built now.
- Model IDs are configuration, not code; do not change `.env` model values as part of this work.
