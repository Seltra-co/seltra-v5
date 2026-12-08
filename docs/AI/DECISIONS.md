# Seltra v5: decisions for the product owner

## Owner answers (2026-12-06)

| # | Answer | What was done |
|---|---|---|
| 1 | Approved. | Free 5 credits a day, 30 a month cap; merged to main. |
| 2 | Approved. | Pro 100-credit shared pool; merged. |
| 3 | Approved (ratio 4). | Set `MODEL_FALLBACK_MAX_PRICE_RATIO=4` on Render. Builder now uses a balanced pool (`AI_BUILDER_POOL`). |
| 4 | Groq stays on the free tier; use free fallbacks. | `GROQ_TIER=free`; Chat spreads over Groq models by their 8k-tokens-a-minute budgets, then Workers AI (`AI_CHAT_POOL`). |
| 5 | Keep $250 (may drop to $150); expect 50 to 100 users until Jan 2027. | `WORKERS_AI_MONTHLY_BUDGET_USD=250`, `GROQ_MONTHLY_BUDGET_USD=0` (0 = no ceiling; free tier costs nothing). |
| 6 | Build an AI load balancer. | `ModelBalancer` (`core/server/src/model_balancer.ts`): run stickiness for prompt cache, per-minute/day request and token budgets, Retry-After cooldowns. |
| 7 | No refunds for failed runs; review in Q1 2027. | Unchanged: failed runs are charged as used. |
| 8 | Give exact prod values. | Listed in BEFORE-AFTER-REPORT.md section 4. Owner sets them on Render. |
| 9 | Figma token is in the backend env. | Must also be set as `FIGMA_ACCESS_TOKEN` on Render Core. Live import **not verified**. |
| 10 | Complete attachment hardening fully. | See MULTIMODAL-ATTACHMENTS-SECURITY.md. |
| 11 | "SEO, GEO and AEO" is correct. | Wording follows the brief. |
| 12 | The 5-minute target is required now. | Chat moved off the build path; build-speed work continues. Build time after deploy is **not measured**. |
| 13 | Approved. | `CHAT_MAX_REQUESTS_PER_MINUTE=20`, `CHAT_MAX_REQUESTS_PER_DAY=300`. |

## Owner answers (2026-12-07)

- Queue requests when models are full; no call should fail for that reason.
- Groq free tier stays, provided overflow goes to the cheapest Workers AI model.
- A higher Workers AI rate limit is acceptable.
- No refunds on failed builds for now.

## Original questions (2026-12-05)

Each item needed a yes, a no or a value.

| # | Decision | Recommendation | Why | If no decision |
|---|---|---|---|---|
| 1 | **Publish the credit allowance**: Free 5 credits a day (00:00 UTC) capped at 30 a month; 1 credit = 200 internal units (about $0.06). | Approve. | One Free day covers a p95 first build (about 3.1 credits). Free worst case is $1.80 per user per month. The UI and the backend finally agree. | Merchants keep seeing "5 credits" while the backend grants 20,000 units. |
| 2 | **Pro shared pool**: 100 credits a month across all 3 projects, $15 unchanged. | Approve 100. | About 25 first builds or 60 edits. Worst-case inference $6.00 (60% margin). | Pro stays on the old token scale. |
| 3 | **Builder fallback price ratio** (`MODEL_FALLBACK_MAX_PRICE_RATIO`). | Set it to 4. This allows Groq gpt-oss-120b but never glm-5.3. | At 1 the builder has no usable fallback: DeepSeek's cached price undercuts everything. | A DeepSeek outage or 429 means builds wait or fail instead of falling back. |
| 4 | **Groq Developer tier** (pay as you go). | Yes. | The current key is Free tier (1K requests a day, 8K tokens a minute). That is not enough for Chat for 1,000 users. Developer gives 250K TPM and 1K RPM. Cost is about $0.000086 per Chat message. | Chat falls back to Workers AI glm-4.7-flash (3.2 s first token) once Groq limits are hit. |
| 5 | **Workers AI monthly ceiling** (`WORKERS_AI_MONTHLY_BUDGET_USD`; Groq likewise). | $1,500 for Workers AI and $150 for Groq at launch, with an alert webhook. | The default of $250 pauses AI mid-month in the "Busy" 1,000-user scenario ($1,270 to $1,450). Workers AI has been billed separately since 2026-12-01. | AI pauses with `ai_capacity_paused` when $250 is reached. |
| 6 | **Workers AI throughput**: buy prepaid AI Gateway credits (50 RPM per model) or ask Cloudflare for a limit increase. | Ask for an increase **and** set item 3. | Paid-only models allow 20 RPM per account. One build makes 14 to 39 calls, so only about 1 or 2 builds can run at once. This is the main blocker for 1,000 users and the 5-minute target. Note: AI Gateway is not covered by the startup credits (AI_Credit.pdf). | Peak-time builds queue or get 429s. |
| 7 | **Refund runs that fail because of Seltra or a provider.** | Yes: refund the run's usage when the gateway reports `provider_error` or `seltra_error`; charge as normal for user cancellation and for partial success that kept work. | The brief requires it; today the ledger charges the usage of failed runs. This changes customer billing behaviour, so it was not done without approval. | Merchants pay for failed runs. |
| 8 | **Production env on Render** (Core). | Update now. | Prod `AI_MODEL_VISION` = glm-5.3-flash and `AI_MODEL_IMAGE` = SDXL. Both were **retired 2026-11-20** (HTTP 410). Also set `AI_MODEL_CHAT`, `GROQ_API_KEY`, budgets, `FIGMA_ACCESS_TOKEN` and `SELTRA_MAX_PROMPT_ATTACHMENTS`. Full list: BEFORE-AFTER-REPORT.md section 4. | Vision requests and the default image model fail. |
| 9 | **Figma access model.** | Launch with Seltra's token (public and shared files); plan Figma OAuth per merchant next. | One token only reads files its account can open, and shares one rate limit across all users. | Merchants' private files fail with a clear 403 message. |
| 10 | **Attachment hardening scope before launch**: magic-byte sniffing, malware scan, Office and spreadsheet parsing. | Magic-byte sniffing before launch; the rest after. | These were not built, and installing parser dependencies was blocked in this session. Images, text PDFs, text and code, and ZIP summaries work today. | Office and spreadsheet files are stored but not understood; the type check relies on the extension. |
| 11 | **"Advanced SEO, GEO and AEO" wording.** | Confirm which is correct. | The brief says "SEO, GEO and AEO"; the desktop upgrade modal says "SEO and AEO". Not changed, per the brief. | The modal and the brief disagree. |
| 12 | **Build speed work** (the 5-minute goal). | Fund it as the next sprint: fewer calls per build, parallel image generation, selective-file edits. | Seltra p50 is 819 s against Lovable's 2 to 3 minutes. This change set removes failure modes but does not make builds faster. | The 5-minute target is not met at launch. |
| 13 | **Chat limits** (20 a minute, 300 a day per user). | Approve. | Worst case $0.77 per user per month. Lovable also gives a "daily chat allowance". | Defaults apply. |
