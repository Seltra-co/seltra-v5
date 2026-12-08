# Seltra v5: before/after report (multimodal, AI economics, credits)

Date: 2026-12-05. "Before" is the current main branch and the production ledger (dev and prod share one ledger). "After" is the change set merged to main on 2026-12-06 (owner decisions in DECISIONS.md). The after numbers come from tests, live provider probes and local runs. **Production after-metrics are not measured yet**: re-run section 4 one week after deploy.

## 1. Results

| Area | Before | After | Evidence |
|---|---|---|---|
| "Prompt too long (309714 > 261632)" | One screenshot (about 1.2 MB base64) was estimated at over 261,632 tokens and rejected. | Estimated at about 1,600 tokens. Core also enforces a hard ceiling of 80% of context minus output before each call. | `model_catalog.test.ts` reproduces both; `context_slimming.test.ts` has 5 ceiling tests |
| Model defaults | Retired models (HTTP 410 since 2026-11-20) in code and examples. Prod vision and image settings use retired models. | Live models; startup warning if a retired model is configured. | `model_catalog.ts`; prod env needs updating (DECISIONS.md, item 8) |
| Builder fallback cost | Could move to glm-5.3, about 4.7 times the cost per call, unseen. | Only fallbacks no dearer than the primary (ratio configurable). | `affordableFallbacks` tests |
| Chat | Ran on the builder model, charged credits, sent about 35k input tokens, and reloaded the preview with a build-failure card. | Groq gpt-oss-20b (free tier) with a balanced fallback pool, 8/8 eval, about 1 s first token locally, 4 to 6k input tokens, Chat-only toolset, no preview reload or failure card. | `chat-eval-2026-12-05.json`; local runs 2026-12-06 |
| Workers AI spend | No ceiling (billed separately since 2026-12-01). | Monthly ceiling per provider, alerts at 50%, 80% and 95%, a clean `ai_capacity_paused` at 100%. | `ProviderSpendGuard` tests |
| Credits shown to merchants | The UI promised "5 credits daily" while the backend granted 20,000 units. No monthly cap. | 5 credits a day = 1,000 units, a 30-credit monthly Free cap, a 100-credit Pro pool shared by all projects, 1-decimal display, reset dates, preflight. | `credits-policy.test.ts` (8), `credits-run-budget.test.ts` (11) |
| Build start | Could start with too little balance and stop partway. | Refused before start (402 with a merchant message); dashboard preflight offers Upgrade. | run-start minimum tests |
| PDF on Seltra models | HTTP 400 from Workers AI. | Bounded, labelled text extraction. | `pdf_text_extract.test.ts` (9); live probe |
| Files per prompt | Up to 10 in the UI; no server limit. | 3, enforced in the browser and in Core. | Typecheck; Core check |
| Paste and drop | Not supported in the dashboard composers. | Ctrl/Cmd+V and drag-and-drop in the dashboard and marketing composers. | Typecheck and lint, 0 errors; **not run in a browser** |
| Voice without SpeechRecognition | "Voice input is not available in this browser" (Firefox, iOS). | Record, then server Whisper (Workers AI, Groq fallback), with a Ghanaian vocabulary prompt. | `transcribe.test.ts` (7); live probes 200; voice eval |
| Voice accuracy (commerce terms) | No prompt: "sadis" for cedis, "TELUSL" for Telecel. | With the prompt: cedis, Telecel, AirtelTigo and waakye correct. | `voice-eval-2026-12-05.md` |
| Figma import | Whole file at depth 3; colours by node name; no typography or spacing; node-id ignored. | Selected frame at depth 8; named styles; type, spacing, effects and layout; frame previews. | `figma_reference.test.ts` (14); **no live import (no token)** |
| Mobile upgrade modal | Listed v4 leftovers (rollover, top-ups, 100 product upgrades, roles, ChatBot). | Same list as desktop Pro features. | `page.tsx` |

## 2. Measured baseline (before)

| Metric | Value | Source |
|---|---|---|
| First build cost (n=66) | p50 $0.012, p90 $0.151, p95 $0.171, max $0.209 | ledger |
| Edit cost (n=23) | p50 $0.035, p90 $0.209, max $0.243 | ledger |
| Completed build time | **p50 819 s, p90 1,014 s** | ledger |
| Model calls per build | p90 39 | ledger |
| Cached input share | 93.5% | ledger |
| Workers AI usage, 8 to 30 Nov | about 1.50M neurons (DeepSeek v4.1 3,594 requests, about 216M input tokens, average about 60k input tokens per call) | Cloudflare GraphQL analytics |
| Workers AI usage, 1 to 5 Dec | about 208k neurons (DeepSeek 577 requests) | same |
| Spend, Nov 2026 | $25.81 | ledger at list prices |
| Lovable first build / edit | about 2 to 3 min, 2.97 credits / under 20 s, 0.80 credits | LOVABLE_BENCHMARK.md |

**The main remaining gap against the "about 5 minutes to live" goal is build time** (Seltra about 14 to 17 minutes against Lovable's 2 to 3). This change set does not fix it. It removes failure modes (false prompt-too-long errors, 410s from retired models, PDF 400s) that turned slow builds into failed ones. Making builds faster needs:
- fewer calls per build (p90 39);
- concurrency headroom (20 RPM on Workers AI paid-only models);
- parallel image generation.

See DECISIONS.md, items 4 and 6.

## 3. Acceptance matrix (brief section 14)

| Case | Status |
|---|---|
| Paste a screenshot and reproduce it | Paste and drag-drop run in the browser (2026-12-08); reproducing it in a build **not verified** |
| Several ordered images | Up to 3, with reordering (run in the browser) |
| PDF brief to app | Text PDFs work (unit and probe); scanned PDFs show a clear "unreadable" note |
| Spreadsheet or catalogue import | `.xlsx` and `.csv` product lists become structured products (unit tests); **no build run**, needs the sandbox deploy |
| Unsupported, oversized, malformed or malicious files | Type checks from file bytes, malware screening and size limits (tests); program and oversized refusals run in the browser |
| Voice on desktop and mobile in all three modes | Server path tested live; **device runs not done** |
| Permission denied, silence, network loss | Plain messages for each (unit test); **not run on devices** |
| Figma simple, complex and image-heavy files; visual diff | Images and icons are downloaded and the built page is compared with the design, at most twice (unit tests); **no live image-heavy run**, no numeric difference score |
| First build with insufficient balance | Refused before start (tested) |
| Small edit after build | Ledger baseline; after not measured |
| Cache reuse | 93.5% cached (ledger) |
| Long conversation compaction | Compaction integration tests pass |
| Concurrent requests, no overspend | Conditional decrement and idempotent settle (tested) |
| Provider failure, no dearer fallback | Tested |
| Daily reset at 00:00 UTC, monthly cap | Tested |
| Free and Pro across projects | Shared per-user pool (tested) |
| Failed Seltra operation refund | Charged as used by owner decision (item 7); review Q1 2027 |
| Dashboard cost by user, project, mode, model, provider | Operator report at `GET /ops/usage` (section 5) |

Test suites run on 2026-12-05:
- **Backend:** 332 pass, 61 skipped, 0 failed (includes the new transcribe suite).
- **Core gateway:** 176 pass.
- **Core app:** 1,720 pass. 7 Windows-only failures (symlinks, git hooks) are pre-existing in files not touched.
- **Frontend:** typecheck clean.

Additional runs on 2026-12-06: Core gateway 192 pass; backend run-service 26 and workspace-file-verification 11 pass; frontend typecheck, lint and build pass; Chat-related Core tests 24 pass.

## 4. Deploy and Render env

No database migration is needed. Backend and Core auto-deploy from main; the sandbox Worker is deployed by the `deploy-core-sandbox-gateway` workflow; the frontend by `deploy-vercel`.

### Render Core (set or replace)

| Variable | Value |
|---|---|
| `AI_MODEL_FALLBACKS` | `@cf/thinkingmachines/inkling-2-small,@cf/zai-org/glm-4.7-flash` |
| `AI_MODEL_TOOL_FALLBACKS` | same as `AI_MODEL_FALLBACKS` |
| `AI_BUILDER_POOL` | `@cf/deepseek-ai/deepseek-v4.1-flash-1017,@cf/thinkingmachines/inkling-2-small,@cf/zai-org/glm-4.7-flash,@cf/google/gemma-4-26b-a4b-it,@cf/qwen/qwen3.8-27b` |
| `MODEL_FALLBACK_MAX_PRICE_RATIO` | `4` |
| `AI_MODEL_REASONING` | blank (remove glm-5.3) |
| `AI_MODEL_FAST` | `@cf/zai-org/glm-4.7-flash` |
| `AI_MODEL_VISION` | `@cf/meta/llama-4-scout-17b-16e-instruct` (replaces retired glm-5.3-flash) |
| `AI_MODEL_IMAGE` | `@cf/black-forest-labs/flux-2-klein-4b` (replaces retired SDXL) |
| `AI_MODEL_CHAT` | `groq:openai/gpt-oss-20b` |
| `AI_MODEL_CHAT_FALLBACKS` | `@cf/zai-org/glm-4.7-flash,@cf/openai/gpt-oss-20b` |
| `AI_CHAT_POOL` | `groq:openai/gpt-oss-20b,groq:openai/gpt-oss-120b,groq:qwen/qwen3.8-27b,@cf/zai-org/glm-4.7-flash,@cf/openai/gpt-oss-20b` |
| `GROQ_API_KEY` | secret (same key as local) |
| `GROQ_TIER` | `free` |
| `CHAT_MAX_REQUESTS_PER_MINUTE` / `CHAT_MAX_REQUESTS_PER_DAY` | `20` / `300` |
| `WORKERS_AI_MONTHLY_BUDGET_USD` | `250` |
| `GROQ_MONTHLY_BUDGET_USD` | `0` (no ceiling) |
| `PROVIDER_BUDGET_ALERT_RATIOS` | `0.5,0.8,0.95` |
| `FIGMA_ACCESS_TOKEN` | secret (same token as the backend) |
| `SELTRA_MAX_PROMPT_ATTACHMENTS` | `3` |
| `SPEND_ALERT_WEBHOOK_URL` | optional |
| `MODEL_GLOBAL_MAX_CONCURRENT`, `MODEL_QUEUE_MAX_WAIT_MS` | optional; defaults `40` and `900000` (15 min) |
| `UPLOAD_MAX_FILES_PER_DAY`, `UPLOAD_MAX_MB_PER_DAY` | optional; defaults `60` and `200` |

### Render backend

| Variable | Value |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | the Workers AI account |
| `CLOUDFLARE_API_TOKEN` | token with Workers AI permission (voice transcription) |
| `GROQ_API_KEY` | secret (transcription fallback) |
| `SELTRA_UNITS_PER_CREDIT`, `FREE_DAILY_CREDITS`, `FREE_MONTHLY_CREDIT_CAP`, `PRO_MONTHLY_CREDITS`, `FIRST_BUILD_MIN_CREDITS`, `RUN_MIN_CREDITS`, `VOICE_TRANSCRIBE_ORDER` | optional; code defaults match the approved plan (200, 5, 30, 100, then the run minimums, `workers-ai,groq`) |

On each user's first credit read, accounts on the old 20,000-unit window move to the new allowance (`plan_allowance_changed`). After one week, re-run `bench/ai-routing/model-eval.mjs` and the ledger percentile queries, then fill in production after-metrics.

## 5. Completion round (2026-12-08)

### Added
- **Queue:** when every model is full, the request waits and the builder shows a notice; it continues on its own. It fails only after 15 minutes of waiting.
- **Restarts:** credits, files and usage records are stored durably and survive. In memory, and reset by a restart: per-minute model counters and the daily upload count. The daily Chat count is rebuilt from usage records.
- **Context:** durable project state (`.seltra/project-state.json`), keyword retrieval (BM25, no embeddings), prompt cleaning and warnings beside instructions found in files, designs and tool output.
- **Files:** product-list import, image resizing, reordering, daily upload limits, unsent message restored after a failed send.
- **Figma:** photo and icon download, screenshot comparison with the design.
- **Chat:** a turn can no longer end with no reply.

### Speed targets and baseline
| Measure | Target | Local baseline (builds since 2026-11-23, before this round) |
|---|---|---|
| First build, p50 / p90 | 300 s / 600 s | 712 s / 6,344 s (42 runs) |
| Edit, p50 | 120 s | 77 s (3 runs, too few to judge) |

The report counts a run with 12 or more model calls as a first build. **The 5-minute goal is not met and the effect of the step budget is not measured**; read `/ops/usage` after the sandbox deploy. p90 includes time a run sat waiting.

Same period: 1,713 calls, $6.25 at list price, $29.21 saved by prompt caching.

### Operator report
`GET /ops/usage?days=7` (add `&format=html` for a page) with header `x-seltra-ops-secret: <CORE_SERVICE_SECRET>`.

### Not built
- A separate background worker for file processing. Parsing runs inside the request, bounded by 3 files and the parser limits.
- Estimates learned from past runs.

### Not verified
- Anything in the agent (project state, step budget, product import, Figma assets and comparison, Chat fallback reply) in a live build: it runs in the sandbox, which has not been redeployed.
- Build quality on `gemma-4-26b` and `qwen3.8-27b`, and their real rate limits.
- Capacity at 100 or 1,000 users (no load test).
- Voice, paste and drag-drop on phones and other browsers.

### Tests (2026-12-08, Windows)
Core app suites touched by this round: 297 pass. Core gateway: 207 pass, 3 fail in `sandbox_git.test.ts` (Windows file locks, file untouched). Backend credit suites: 31 pass. Frontend: 18 pass, typecheck clean. A full core app run did not finish within 10 minutes; its failures seen were in shell, build and git tools that this round did not change.

### Browser checks (local, 2026-12-08)
Paste, drag-drop, reorder, refusing a program and an oversized PDF, a Chat message end to end, Groq limit spilling to Workers AI, the queue notice and the queued request completing. Chat on `glm-4.7-flash` twice gave a wrong button colour: it is the cheapest route, not the most accurate.

## 6. Live Figma first build and close-out (2026-12-08)

One run, local frontend, backend and gateway, agent in the redeployed Cloudflare sandbox. Design: a travel landing page ("Legacy (Copy)").

| Measure | Result |
|---|---|
| Send to finished | **609 s** |
| Of which waiting for the merchant to answer the second planning question | 120 s |
| Seltra's working time | at most about 490 s (the short wait on the first question was not measured) |
| App preview first shown | 233 s after send, including the 120 s wait |
| Target for a first build | 300 s: **not met** |

One run is not a p50. Credits and tokens for this run were not measured.

**Worked:** a new project, the design's headline, hero photo and press logos, working search and filters, and the agent's own browser check at phone and desktop widths.

**Fidelity gaps:** the destination and story cards have no travel photos. The images saved for those cards were logos and wordmarks, so the agent replaced them with text tiles and wrote sample copy. The screenshot comparison with the design was not checked separately.

**Found and fixed during the run (not yet deployed):**
- A dead Figma sign-in (`403 Invalid token`) said "your account cannot open this file". It now offers Connect Figma.
- Importing from the home screen opened the last project, so sending would have changed it. It now only attaches the design.

**Found, not fixed:**
- A planning question asked which devices to support and recommended "Desktop only".
- The project was first named "This From Figma Project".

**Figma import is switched off until Figma approves the app.** Before approval only Seltra's own Figma plan can sign in. With `NEXT_PUBLIC_FF_FIGMA_IMPORT` unset or `false`, the import button shows "Coming in v5.1.0". After approval, set it to `true` on Vercel and redeploy the frontend. The photo gap above should be fixed before turning it on.

## 7. Figma fidelity rework (2026-12-08)

Why the first import looked nothing like the design: the full-page render (9.7 MB) was over the 4 MB limit and silently dropped, only 10 pictures were fetched, and only 24 text snippets with no positions were sent.

Now the builder gets every visible layer (position, text, fonts, colours), up to 36 pictures, icons, a JPEG page render cut into readable pieces, and the brand name. One test build (Figma's saved responses replayed through the same importer, because the account was rate limited) matched the design's sections, order, wording, photos, logos and colours at 1280 px. Seen gaps: sections too close together (since addressed, not yet re-tested) and no design icons in the replay.

That build took about 14 minutes including three planning questions and a declined package install, both since fixed and not yet re-tested. The 5-minute target is not met.

**Figma plan limits:** a Starter-plan account with a View or Collab seat gets very few file reads and renders; ours was blocked for about 61 hours after a day of testing. Seltra now says how long to wait instead of retrying for minutes. Merchants on such plans will hit this.

