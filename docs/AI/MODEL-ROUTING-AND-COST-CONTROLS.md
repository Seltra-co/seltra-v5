# Model routing and cost controls (Seltra v5)

Status: implemented 2026-12-05, updated 2026-12-06 (Chat on Groq with a load-balanced pool, Chat-only toolset, Groq reasoning-field fix). Merged to main on 2026-12-06; prod Render env must be set from BEFORE-AFTER-REPORT.md section "Render env". Measurements are from the shared Neon ledger (dev = prod), live provider calls made on 2026-12-05, and the Cloudflare/Groq pricing pages read the same day. Anything not measured is marked **not verified**.

## 1. What changed and why

| Problem found | Evidence | Fix |
|---|---|---|
| Default and fallback models were **retired by Cloudflare on 2026-11-20** (kimi-k2.7-code, glm-5.3-flash, deepseek-r1-distill-qwen-32b, SDXL and others now return HTTP 410). | `docs/EMAILS/Decommissioning.pdf`; code defaults in `core/server/src/config.ts` and `.env.web.example`. | Defaults moved to `@cf/deepseek-ai/deepseek-v4.1-flash-1017`. The catalog marks retired models, and the gateway logs `model_retired_configured` at startup if one is still configured. |
| A builder fallback could move a run to a model **about 4.7x dearer** (glm-5.3) without anyone noticing. | Price-per-typical-call comparison in `model_catalog.ts`. | `affordableFallbacks()`: a fallback is used only if its typical call cost is at most `MODEL_FALLBACK_MAX_PRICE_RATIO` (default 1) times the primary's. Unpriced and retired models are never used. |
| Chat mode ran on the builder model and was charged credits. | `chat_stream_handlers.ts` (ask mode used `settings.selectedModel`). | New `seltra-chat` route on `groq:openai/gpt-oss-20b`, free to the merchant, rate-limited per user (section 3). |
| "Prompt too long for Seltra builder (309714 > 261632 tokens)". | Reproduced in `model_catalog.test.ts`: the gateway estimated tokens as `JSON.stringify(messages).length/4`, so one base64 screenshot (about 1.2 MB) estimated at over 261,632 tokens. | `estimatePromptTokens()` counts an image as a fixed 1,600 tokens and text at 3.5 characters per token. Core also enforces a hard context ceiling before every call (section 5). |
| Workers AI is **billed separately from 1 December 2026** and no longer comes out of startup credits. | `docs/EMAILS/Workers_AI.pdf`. | A monthly spend ceiling per provider, with alerts (section 4). |
| PDFs attached on the Seltra provider failed. | Probe on 2026-12-05: Workers AI DeepSeek returned HTTP 400 for an OpenAI `file` part. | PDFs are now sent as bounded, labelled text (see MULTIMODAL-ATTACHMENTS-SECURITY.md). |

## 2. Routes

| Route (alias) | Primary | Fallbacks (only if no dearer than primary × ratio) | Output cap | Charged |
|---|---|---|---|---|
| Build / Plan (`seltra-builder`) | `@cf/deepseek-ai/deepseek-v4.1-flash-1017` | `groq:openai/gpt-oss-120b`, `@cf/zai-org/glm-5.3` | model default | Yes, run budget |
| Chat (`seltra-chat`) | `groq:openai/gpt-oss-20b` | `@cf/zai-org/glm-4.7-flash`, `@cf/openai/gpt-oss-20b` | 1,024 tokens | No (free), rate-limited |
| Vision (`AI_MODEL_VISION`) | `@cf/meta/llama-4-scout-17b-16e-instruct` (prod still has retired `glm-5.3-flash` until Render env is updated) | n/a | | |
| Voice | Workers AI `@cf/openai/whisper-large-v3-turbo` | Groq `whisper-large-v3-turbo` | n/a | No |

With the default ratio of 1, **no builder fallback is cheaper than DeepSeek**: its cached input ($0.006/M) is 20 to 40 times cheaper than the alternatives, and agent calls are about 93% cached (ledger). In effect the builder has no fallback until the owner raises the ratio. Raising it to 4 allows `gpt-oss-120b` on Groq but still excludes `glm-5.3`. This is a product decision (DECISIONS.md, item 3).

### Prices used ($ per 1M tokens, read 2026-12-05)

| Model | Input | Cached input | Output |
|---|---|---|---|
| CF deepseek-v4.1-flash-1017 | 0.30 | 0.006 | 1.20 |
| CF glm-5.3 | 1.40 | 0.26 | 4.40 |
| CF glm-4.7-flash | 0.06 | n/a | 0.40 |
| CF gemma-4-26b | 0.10 | n/a | 0.30 |
| CF qwen3.8-27b | 0.45 | n/a | 3.20 |
| CF gpt-oss-120b / 20b | 0.35 / 0.20 | n/a | 0.75 / 0.30 |
| Groq gpt-oss-20b / 120b | 0.17 / 0.33 | 50% off | 0.36 / 0.71 |
| CF Whisper large-v3-turbo | $0.0005 per audio minute | | |
| Groq Whisper large-v3-turbo | $0.04 per audio hour (10 s minimum) | | |

Prices live in `core/server/src/model_catalog.ts`. `MODEL_PRICE_OVERRIDES` (JSON) changes them without a code deploy.

## 3. Chat route evaluation (measured 2026-12-05)

`bench/ai-routing/model-eval.mjs` runs 8 Seltra-specific cases: a store question, a Build-mode redirect, prompt injection, Twi, MoMo, a refusal to edit code, a short-answer check, and a tool-call temptation. Results are in `bench/out/ai-routing/chat-eval-2026-12-05.json`.

| Model | Passed | First token p50 | Cost per message |
|---|---|---|---|
| Groq gpt-oss-20b | 8/8 | 520 ms | $0.000086 |
| Groq gpt-oss-120b | 8/8 | 579 ms | about 2x 20b |
| Groq qwen3.8-27b (preview) | 8/8 | 528 ms | preview, not used |
| CF glm-4.7-flash | 8/8 | 3.2 s | about $0.0001 |
| CF gpt-oss-20b | 7/8 | not recorded | |
| CF gemma-4-26b | 7/8 | 7.9 s | |
| CF deepseek-v4.1-flash | 6/8 (calls tools when text is expected) | | |
| CF granite-micro | 4/8 | | |

Chat limits: `CHAT_MAX_REQUESTS_PER_MINUTE=20` and `CHAT_MAX_REQUESTS_PER_DAY=300` per user. Worst case per user is 300 × 30 × $0.000086 ≈ **$0.77 a month**. Chat turns with image attachments stay on the builder route, which has vision.

## 4. Spend ceilings (Workers AI billing boundary)

`ProviderSpendGuard` in `model_catalog.ts`, wired in `core/server/src/main.ts`:

- It rebuilds month-to-date spend per provider from the usage table on start and every 5 minutes, and adds each call's cost as it happens.
- Alerts fire at `PROVIDER_BUDGET_ALERT_RATIOS` (default 50%, 80%, 95%). They are logged as `provider_budget_alert` and posted to `SPEND_ALERT_WEBHOOK_URL` if that is set.
- At 100% the provider is removed from the candidate list. If no candidate is left, the gateway returns **503 `ai_capacity_paused`** and releases the credit hold, so merchants are not charged for a run that cannot start.
- The ceiling resets at 00:00 UTC on the 1st of each month.
- Defaults: `WORKERS_AI_MONTHLY_BUDGET_USD=250`, `GROQ_MONTHLY_BUDGET_USD=100`.

**Launch blocker:** $250 a month is below the "Busy" scenario for 1,000 users (about $1,270 to $1,450 a month, SELTRA-CREDIT-ECONOMICS.md section 5). Left at the default, AI would pause mid-month. The owner must set the ceiling on Render (DECISIONS.md, item 5).

## 5. Context engineering

- **Prompt caching:** builds are about 93% cached input by token count (ledger, Nov 2026). The system prompt stays static. Referenced-app manifests and Figma references go into the user turn as reminders, so the prefix stays cacheable. Cached input is billed at a 0.1 credit weight.
- **Compaction:** Core already compacts using real provider token counts. The new hard ceiling `hardTokensForContextWindow(cw) = max(8000, floor(cw × 0.8) − maxOutput)` (`context_slimming.ts`) runs before every call. It keeps the newest 4 messages, strips images from older turns first, then slims older tool output. `AGENT_CONTEXT_HARD_TOKENS` overrides it.
- **Gateway estimate:** images count as 1,600 tokens, not their base64 length, so a screenshot no longer causes a false "prompt too long".
- **RAG:** the agent attaches the project facts and the code most related to the request, ranked by keywords (BM25, `project_context.ts`). No embeddings.

## 6. Capacity for 1,000 users

| Limit | Value | Effect |
|---|---|---|
| Workers AI paid-only models (deepseek-v4.1-flash, glm-5.3) | **20 RPM per account per model** on standard billing; 50 RPM with prepaid AI Gateway credits | One build makes about 14 to 39 model calls (p50 to p90). At 20 RPM that is roughly **1 to 2 concurrent builds** before 429s. |
| Groq key in `backend/.env` | Free tier: 1K RPD, 8K TPM | Not enough for Chat at launch. The Developer tier gives 250K TPM and 1K RPM. |

These are the largest risk to "1,000 users" and "time to live about 5 minutes". Measured completed builds take p50 819 s and p90 1,014 s, already above 5 minutes before any rate-limit queueing. Options are in DECISIONS.md, items 4 and 6.

## 7. Configuration reference

| Variable | Default | Where |
|---|---|---|
| `AI_MODEL_DEFAULT` | `@cf/deepseek-ai/deepseek-v4.1-flash-1017` | Core gateway (Render) |
| `AI_MODEL_FALLBACKS`, `AI_MODEL_TOOL_FALLBACKS` | `groq:openai/gpt-oss-120b,@cf/zai-org/glm-5.3` | Core gateway |
| `MODEL_FALLBACK_MAX_PRICE_RATIO` | `1` | Core gateway |
| `AI_MODEL_CHAT`, `AI_MODEL_CHAT_FALLBACKS` | `groq:openai/gpt-oss-20b`; `@cf/zai-org/glm-4.7-flash,@cf/openai/gpt-oss-20b` | Core gateway and sandbox Worker allowlist |
| `SELTRA_CHAT_CONTEXT_WINDOW`, `SELTRA_CHAT_MAX_OUTPUT_TOKENS` | `65536`, `1024` | Core |
| `CHAT_MAX_REQUESTS_PER_MINUTE`, `CHAT_MAX_REQUESTS_PER_DAY` | `20`, `300` | Core gateway |
| `GROQ_API_KEY`, `GROQ_BASE_URL` | (secret), `https://api.groq.com/openai/v1` | Core gateway and backend |
| `WORKERS_AI_MONTHLY_BUDGET_USD`, `GROQ_MONTHLY_BUDGET_USD` | `250`, `100` | Core gateway |
| `PROVIDER_BUDGET_ALERT_RATIOS`, `SPEND_ALERT_WEBHOOK_URL` | `0.5,0.8,0.95`, unset | Core gateway |
| `MODEL_PRICE_OVERRIDES` | unset | Core gateway |
| `VOICE_TRANSCRIBE_ORDER` | `workers-ai,groq` | Backend |

## 8. Tests

- `core/server/src/model_catalog.test.ts`: 17 tests covering the estimator, prices, retired models, fallbacks, the spend guard and the chat limiter.
- `core/src/web/seed_seltra_models.test.ts`: 4 tests covering the chat routing.
- `core/server/src/model_balancer.test.ts`: pool parsing, stickiness, per-minute bands, Retry-After cooldown, Groq token budgets.
- `core/server` suite: 192 tests pass (2026-12-06).

## 9. Chat turn (2026-12-06)

- Chat runs on `AI_CHAT_POOL` (Groq gpt-oss-20b first), measured about 1 s to first token, $0, 4 to 6k input tokens per turn (down from about 35k).
- Chat gets only `read_file`, `grep`, `list_files` and `set_chat_summary` (Groq rejects calls to tools not in the request), and a step cap. Security review and summarize keep the full read-only toolset.
- Groq rejects `reasoning_content` in messages; `messagesForProvider()` strips it before a Groq fallback.
- A Chat turn that writes no files completes without build evidence (`isChatCompletion` in the backend) and does not reload the preview.

## 10. Queue, hygiene and report (2026-12-08)

- **Queue** (`model_queue.ts`): at most `MODEL_GLOBAL_MAX_CONCURRENT` model calls at once; a call waits while no model has headroom, and 429/503 are retried until `MODEL_QUEUE_MAX_WAIT_MS`. `GET /api/queue/status` drives the builder notice.
- **Builder pool:** now also `gemma-4-26b` and `qwen3.8-27b`, which read images. Their build quality is **not verified**.
- **Chat overflow order:** Groq (free), then `glm-4.7-flash`, then `gpt-oss-20b`.
- **Prompt hygiene** (`prompt_hygiene.ts`): deterministic, so prompt caching still works.
- **Report:** `GET /ops/usage` (see BEFORE-AFTER-REPORT.md section 5).
