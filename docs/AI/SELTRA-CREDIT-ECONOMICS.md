# Seltra credit economics (v5)

Status: the owner approved items 1 and 2 on 2026-12-06 (DECISIONS.md), and the code is merged to main. No refunds for failed runs; reviewed in Q1 2027 (item 7). Pricing ($15 Pro) and plan benefits are unchanged.

Sources: the shared Neon ledger (`user_credit_ledger`, `usage_event`; dev and prod share it), November 2026 to 5 December 2026; Cloudflare and Groq price pages read 2026-12-05. Volumes are small: **4 active users and 89 runs**. Treat percentiles as directional and re-run `bench/ai-routing` after launch.

## 1. Measured cost per operation

Inference cost at current prices, including cached input:

| Operation | n | p50 | p90 | p95 | Max | Internal units p50 / p90 / p95 / max |
|---|---|---|---|---|---|---|
| First build | 66 | $0.012 | $0.151 | $0.171 | $0.209 | 27 / 492 / 617 / 856 |
| Edit | 23 | $0.035 | $0.209 | n/a | $0.243 | 107 / 642 / n/a / 932 |

- 93.5% of input tokens are cache hits. DeepSeek's cached rate ($0.006/M) is why builds are cheap. Losing the cache would multiply cost by about 10.
- **Edits currently cost more than first builds** (p50 14 model calls). The brief expects the opposite. The new hard context ceiling and image stripping help, but selective-file editing is the real lever (section 6).
- Completed build time: p50 819 s, p90 1,014 s, against the 5-minute target (see BEFORE-AFTER-REPORT.md).
- Total inference spend for November 2026 was $25.81.
- **Not measured:** sandbox/container runtime, R2 storage, Neon, Render. These are fixed or near-fixed at this scale and are not attributed per operation. Image generation (flux-1-schnell) is metered separately as `imageCredits`.

## 2. Unit of account

- The ledger meters in internal units of about 1,000 weighted tokens (`ai/model-router.ts`, unchanged). Cached input is weighted 0.1.
- **1 merchant credit = 200 units** (`SELTRA_UNITS_PER_CREDIT`). That is about $0.055 at the measured cost per unit; this model rounds it to **$0.06**.
- Merchants see credits to one decimal place. A p95 first build is about 3.1 credits and the largest seen was 4.3, so **one Free day (5 credits) covers a complete first build**. That keeps the advertised "5 AI credits daily" true and meaningful.

## 3. Plans as implemented (env-driven, no code deploy needed to tune)

| | Free | Pro ($15/month, unchanged) |
|---|---|---|
| Grant | 5 credits a day (`FREE_DAILY_CREDITS`) | 100 credits a month (`PRO_MONTHLY_CREDITS`) |
| Reset | 00:00 UTC daily; no rollover | 1st of the month, 00:00 UTC |
| Cap | 30 credits granted per UTC month (`FREE_MONTHLY_CREDIT_CAP`) | Pool is the cap |
| Scope | Per user (1 project) | **One pool per user shared by all 3 projects** (the ledger is per user, not per project) |
| Chat | Free, rate-limited (20/min, 300/day) | Same |
| Run start minimum | First build 4 credits (`FIRST_BUILD_MIN_CREDITS`), edit 0.5 (`RUN_MIN_CREDITS`) | Same |

The Free monthly cap stops daily grants once 30 credits have been granted in the month, so daily credits cannot be farmed. Lovable's Free plan uses the same shape (5 a day, 30 a month), checked in the browser on 2026-12-05.

### Integrity rules (all already in the ledger; tested)

- **Hold once, settle once.** `reserveRunBudget` atomically holds credits before a run. `settleRunBudget` charges actual usage and refunds the rest, and is idempotent by reservation id, so retries are not charged twice.
- **No negative balance.** An overrun is charged only up to the balance; the remainder is recorded as `shortfall`.
- **Parallel runs cannot overspend.** Holds are conditional decrements (`balance >= hold`). Stale holds are released.
- **Preflight.** A run that cannot hold the start minimum is refused before it starts, with a 402 and a merchant-readable message. The dashboard checks the balance first and offers Upgrade, so no build is started only to be cut off.
- **Accounts on the old scale** (20,000-unit windows) move to the new allowance on their first read after deploy, recorded as `plan_allowance_changed`.
- **Hidden work is not shown as separate messages.** Compaction, retrieval and safety calls are counted inside the run's usage, not listed to the merchant.

### Gap: failed runs

Settlement charges the usage of a run that failed because of a provider or Seltra error. The brief says such failures should not consume credits. Fixing this needs the gateway to report the run's outcome and the backend to refund on `provider_error` or `seltra_error`. That changes customer billing behaviour, so it was **not changed without approval** (DECISIONS.md, item 7).

## 4. Preflight estimate

`creditSummary().estimates` returns `{ firstBuild: 4, edit: 0.5 }` credits. The dashboard shows these before a run, and the backend reserves at least that much. This is a **fixed upper bound**, not yet the learning estimator the brief asks for. The data to build one is recorded per run: role, calls, tokens in, tokens out, cached tokens. The next step is a per-task-class p90 refreshed nightly (not implemented, not verified).

## 5. Simulation (monthly, inference only)

Assumptions. These are **assumptions, not observations**: the ledger has 4 users.

- 1 credit costs $0.06.
- "Typical": Free users use 15% of their monthly cap, Pro users 50% of their pool, 10 Chat messages a month each.
- "Busy": 60%, 80% and 25 messages.
- "Worst case": every Free user uses all 30 credits, every Pro user all 100 credits, and every user sends the maximum Chat volume.

| Users | Pro share | Scenario | Inference cost/mo | Pro revenue/mo | Net |
|---|---|---|---|---|---|
| 100 | 5% | Typical | $41 | $75 | $34 |
| 100 | 5% | Busy | $127 | $75 | -$52 |
| 100 | 10% | Typical | $54 | $150 | $96 |
| 100 | 10% | Busy | $145 | $150 | $5 |
| 500 | 5% | Typical | $204 | $375 | $171 |
| 500 | 5% | Busy | $634 | $375 | -$259 |
| 500 | 10% | Typical | $272 | $750 | $478 |
| 500 | 10% | Busy | $727 | $750 | $23 |
| 1,000 | 5% | Typical | $407 | $750 | $343 |
| 1,000 | 5% | Busy | $1,268 | $750 | -$518 |
| 1,000 | 5% | Worst case | $2,784 | $750 | -$2,034 |
| 1,000 | 10% | Typical | $544 | $1,500 | $956 |
| 1,000 | 10% | Busy | $1,454 | $1,500 | $46 |
| 1,000 | 10% | Worst case | $2,994 | $1,500 | -$1,494 |

Per user:
- Free worst case: 30 × $0.06 = **$1.80 a month**.
- Pro worst case: 100 × $0.06 = **$6.00 a month**, a 60% gross margin on $15 before transaction fees.
- Chat worst case: about **$0.77 a month**.
- At 1,000 users with 10% on Pro and busy Pro usage, Free users can use up to **63% of their cap** before the month loses money.

What protects the business:
1. The Free monthly cap.
2. The provider spend ceiling (`WORKERS_AI_MONTHLY_BUDGET_USD`). When it is reached, builds pause with `ai_capacity_paused` instead of spending.
3. The Chat rate limits.

The spend ceiling must be set from this table. The default of $250 would pause a 1,000-user launch in the Busy scenario.

## 6. Recommendations

1. **Approve and deploy** Free 5/day capped at 30/month and Pro 100/month. These fit a first build in one Free day and give Pro about 25 first builds or about 60 edits.
2. **Set the Workers AI ceiling** to the scenario you are prepared to fund, for example $1,500 a month for 1,000 users at Busy.
3. **Reduce edit cost.** Route small edits to selected files only, using the existing context engine. The target is edit p50 below first build p50.
4. **Learning estimator.** Nightly p90 per task class to replace the fixed 4 / 0.5 bounds.
5. **Refund infrastructure failures** (section 3, gap), after approval.
6. Re-run this model at 30 and 60 days with real cohorts.
