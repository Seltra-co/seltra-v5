# Time to value in 5 minutes: algorithm, complexity, and how it applies to Seltra v5

Audience: Seltra engineering. Status: design. Section 6 says, for each part, whether it exists in the repo or still has to be built.
The time figures are **target budgets**, not measurements. Measured stage times come from the timed runs T1–T12 and from the `ttv_stage` events in §7.

## 1. Definition

**Time to value (TTV)** = the moment the preview is **usable and verified**, minus the moment the server **accepted** a valid Build request (`distributed-machine:dispatch` passed preflight).

- **Usable and verified** means all of the following:
  - the app compiles (`run_evidence.build.exitCode === 0`);
  - the preview answers 2xx through the preview host (`preview_probe`);
  - browser QA has no high-severity finding, or reported `unavailable` with its reason.
- **Target:** p90 TTV ≤ **300 s** for the benchmark envelope: tiers `trivial` and `standard` from `build_sizing.ts`, plus `full` apps that are split into stages (§3.1).
- **Returning visit:** the last good preview is on screen in ≤ **3 s**, without waiting for a sandbox (`last_good_preview.ts`).

## 2. Why builds are slow today: the critical path

The build is a DAG of stages. Today almost all of them run **one after another**:

```
accept → preflight → [wake/allocate sandbox] → [restore source from GitHub/R2] → [pnpm/npm install]
       → [model plan + generate, s steps] → [typecheck/build] → [browser QA] → [repair?] → preview ready
       → (turn end) save to GitHub + R2 → last-good capture
```

The wall clock is the **sum** of every stage. Three facts from the code make that sum large:

1. **Dependencies are installed on every fresh sandbox.**
   - `app_runtime_service.ts` runs `pnpm … install` or `npm install --legacy-peer-deps` before `dev`.
   - The sandbox image (`core/edge/sandbox-gateway/image/Dockerfile`) bakes in the runtime's own `node_modules`, but **not** the app template's dependencies.
   - Almost every generated app starts from the same Vite + React + shadcn template, so the same packages are downloaded again on every build.
2. **The infrastructure work does not overlap model generation.** The model cannot write a file until the sandbox is up and restored, although planning does not need the sandbox.
3. **Each model step costs the whole history again.**
   - A naive agent loop re-sends a growing context, so total tokens grow as O(s²·c) in the number of steps s.
   - `build_sizing.ts` already caps s per tier. What is still missing is compact context per step.

## 3. The algorithm (TTV-5)

TTV-5 is a **deadline-aware build scheduler** built from six parts.

### 3.1 Admission: estimate first, split if needed

When the request is accepted, predict TTV before spending anything:

```
T̂(request) = Σ over critical-path stages of p90_stage(tier, cache_state)
```

- `tier` comes from the planner's `complexity`: trivial, standard or full.
- `cache_state` says whether the sandbox is warm, the dependencies are cached, and the project already exists.
- `p90_stage` is an exponentially weighted p90 per (stage, tier, cache_state), learned from `ttv_stage` events. Updating it is O(1).

If T̂ > 300 s, the request is not run silently past the target. It is **split into stages**:
1. **Stage 1** (≤ 300 s) delivers a usable core: shell, navigation, the main flow, and real data wiring.
2. **Later stages** are queued as follow-up builds, and the merchant is told so.

This is what the directive asks for ("explain and split it into stages before execution").

### 3.2 Speculative parallel start

As soon as a request is accepted, start two branches **at the same time**:

- **Branch A (infrastructure):**
  - allocate or wake the sandbox;
  - restore the source;
  - hydrate dependencies from the cache (§3.3);
  - start the dev server on the current tree, so the preview shell is up.
- **Branch B (model):**
  - prepare the context;
  - plan;
  - generate the first batch of files into memory.

The two branches join at the first file write. The critical path becomes:

```
T = max(T_A, T_B_first_batch) + T_rest_of_generation + T_verify + T_preview
```

Because model planning usually takes 20–40 s, a warm-ish sandbox costs **nothing** on the critical path. A cold one costs only `max(0, T_A − T_B_first_batch)`.

Branch A is also started **before** submission when the merchant opens a project or starts typing in the composer, using a debounced, idempotent `prewarm`. Allocation is already idempotent on the Worker side, so a duplicate prewarm is free.

### 3.3 Content-addressed dependency cache

```
key = sha256(normalized(package.json dependencies + devDependencies) + lockfile + node major + platform)
```

1. **Base layer:** bake the template's lockfile into the sandbox image, either as a populated **pnpm content-addressed store** or as a prebuilt `node_modules` tarball. Most new apps then install in seconds (`pnpm install --offline`).
2. **Project layer:** after a successful install, record `key → store present` for the workspace. A wake on the same key skips install entirely when `node_modules` survived. Otherwise it links from the store.
3. **Delta install:** when the agent adds packages, install only the difference (`pnpm add <new>`), never the full tree.
4. **Miss path:** a network install, then populate the store, so the next app with the same key hits the cache.

The cache stays safe: it is content-addressed and keyed by the lockfile, the image stays read-only, and the per-workspace store sits in the sandbox volume. Nothing is shared between tenants except public npm packages.

### 3.4 Bounded, batched generation with compact context

- Keep the tier caps from `build_sizing.ts` (step cap and target steps per tier).
- Write files in batches by layer, so each model step writes several files.
- **Compact context:** each step gets the plan, the file index (paths and signatures), and the last tool result. It does not get the whole transcript. Earlier tool output is summarised once into a fixed-size scratchpad.
- **Model queue:** time waiting in `model_queue.ts` counts toward TTV. Show it, and route to an equivalent model through `model_balancer.ts` when the expected wait is more than the slack (§3.6).

### 3.5 Incremental verification and bounded repair

- **Typecheck incrementally** (`tsc --incremental` with `.tsbuildinfo` kept in the workspace), so a check covers only the changed files and their dependents.
- **Probe the preview** through the dev server, which hot-reloads changes, instead of running a full production build on the critical path. The production build that `run_evidence` needs runs **after** the preview is shown, as part of saving.
- **Run browser QA** (`browser_qa.mjs`) on the routes the plan touched, at one phone and one desktop size.
- **Repair** at most R = 2 times. Each repair gets only the localised errors, meaning the file, line and message, not the whole app.

### 3.6 Deadline scheduler and progressive preview

Every stage *i* gets a deadline. Slack is:

```
slack_i = 300 s − elapsed − Σ p90(remaining critical-path stages)
```

When slack drops below zero, the scheduler degrades in this fixed order. It never skips verification.

1. Move optional work off the critical path: generated images become labelled placeholders, then fill in afterwards. Polish passes move into the next turn.
2. Narrow QA to the main route.
3. Lower the repair budget from 2 to 1, and tell the merchant that something is left.

**Progressive preview.** The preview is registered as soon as the dev server answers, and updates through hot reload. The merchant sees the app take shape. "Value" is still counted only at the verified point.

**Off the critical path, always:**
- the GitHub/R2 save;
- the last-good capture;
- the production build for evidence;
- image generation;
- usage reporting.

These already run at turn end or in the background.

## 4. Pseudocode

```ts
async function build(request): Promise<Preview> {
  const t0 = now()
  preflight(request)                                    // credits held, limits checked (done in dispatch_preflight)
  const tier = request.blueprint?.complexity ?? estimateTier(request)
  const plan = admission(request, tier)                 // T̂ ≤ 300 s, or a split into stages
  const infra = startInfra(request.workspace)           // branch A: wake → restore → hydrateDeps → devServer
  const model = startPlanning(request, plan.stage1)     // branch B: context → plan → first batch in memory
  const [runtime, firstBatch] = await Promise.all([infra, model.firstBatch])
  await runtime.write(firstBatch)
  for await (const batch of model.rest({ stepCap: TIERS[tier].stepCap, compactContext: true })) {
    await runtime.write(batch)
    if (slack(t0) < 0) degrade()                        // images → placeholders, QA → main route, R → 1
  }
  for (let r = 0; ; r++) {
    const check = await verifyIncremental(runtime, plan.touchedRoutes)   // tsc --incremental, probe, QA
    if (check.ok) break
    if (r >= repairBudget()) return reportHonestly(check)                // never claim a pass
    await model.repair(check.localisedErrors)
  }
  emit('ttv_reached', now() - t0)
  background(() => saveDurably(runtime), () => captureLastGood(runtime), () => productionBuildEvidence(runtime))
  return runtime.preview
}
```

## 5. Complexity

The variables are:

| Symbol | Meaning |
|---|---|
| s | model steps |
| c | context per step |
| n | files in the app |
| Δ | changed files |
| d | dependencies |
| L | lockfile size |
| F | dependency files |
| R | repairs |
| V, E | stages and edges of the build DAG (about 12 of each) |

| Part | Time | Space | Note |
|---|---|---|---|
| Admission estimate | O(1) lookups + O(V+E) critical path | O(V) | V and E are constants, so O(1) in practice |
| EWMA p90 update | O(1) per event | O(stages × tiers × cache states) | constant |
| Dependency key | O(L) hash | O(1) | |
| Dependency hydrate, hit | O(F) local links or copy, **no network** | content-addressed store O(Σ unique package versions), shared by all apps on an image | |
| Dependency hydrate, miss | O(d) network fetch + O(F) | same | populates the store |
| Generation, naive | O(s²·c) tokens; wall clock grows with them | O(s·c) | the history is re-sent every step |
| Generation, compact | **O(s·c)** tokens; wall clock O(s·(latency + c/throughput)) | O(c) per step + O(n) file index | s ≤ step cap, so bounded per tier |
| Typecheck, full | O(n) | O(n) | |
| Typecheck, incremental | **O(Δ + dependents(Δ))** | O(n) for the `.tsbuildinfo` | |
| Repair | O(R·s_r), with R ≤ 2 | O(errors) | bounded |
| Durable save | O(Δ) git diff | O(Δ) | off the critical path |
| Return visit (last-good) | O(1) R2 GET + O(size of files served) | 2 builds per app in R2 | no sandbox |

**Wall clock.** Today the stages add up:

```
T_now  = Σ T_stage
T_ttv5 = max(T_infra, T_plan) + T_gen(s ≤ cap) + T_verify(Δ) + R·T_repair
```

On a dependency-cache hit, the install term falls from about O(d) network round trips to a local O(F) operation. The infrastructure term leaves the critical path whenever T_infra ≤ T_plan.

## 6. How it applies to this repo

| Part | Where it lives | State |
|---|---|---|
| Accept + preflight | `core/server/src/dispatch_preflight.ts`, `run_budget.ts` `hold()` | **Exists** (this release): credits held before any model call |
| Tier and step caps | `core/src/pro/main/ipc/handlers/local_agent/build_sizing.ts`, blueprint `complexity` | **Exists**. To add: the T̂ predictor and stage splitting (§3.1) |
| Parallel infra and prewarm | `core/server/src/tenant_runtime_supervisor.ts` (`sandbox_allocate`), `execution_provider.ts` | **Partly**: allocation is idempotent and timed (`allocateMs`). To add: a `prewarm` call on project open and composer focus, and starting branch A at accept instead of at the first tool call |
| Dependency cache | `core/src/ipc/services/app_runtime_service.ts` (install command), `core/edge/sandbox-gateway/image/Dockerfile` | **Missing**. Bake the template's pnpm store into the image; key on the lockfile hash; `--offline` on a hit; delta `pnpm add` |
| Compact context | local agent prompt and tool loop (`core/src/pro/main/ipc/handlers/local_agent/`) | **Partly**: batching rules exist per tier. To add: the scratchpad summary and file index in place of the full history |
| Model queue visibility | `core/server/src/model_queue.ts`, `model_balancer.ts` | **Exists** (queue status, position, wait). To add: queue wait counted as a TTV stage, and slack-based rerouting |
| Incremental verify | `preview_probe.ts`, `run_evidence.ts`, `browser_qa.mjs` in the image | **Partly**: probe, evidence and QA exist. To add: `tsc --incremental` with a persisted `.tsbuildinfo`, and QA limited to touched routes during the turn |
| Evidence build off the critical path | `run_evidence.ts` (runs after the verified save) | **Exists** |
| Durable save off the critical path | `durability/persistence.ts`, `gateway.ts` (turn end; keeps running if the tab closes) | **Exists** (this release) |
| Return visit | `durability/last_good_preview.ts`, `GET /api/preview/last-good` | **Exists** (this release) |
| Truthful progress | dashboard run watcher (`frontend/app/(dashboard)/dashboard/page.tsx`) | **Partly**: stages are shown. To add: elapsed time and the current stage from `ttv_stage` |

## 7. Measuring it

Emit one structured event per stage from the gateway:

```json
{ "event": "ttv_stage", "runId": "...", "tier": "standard", "stage": "deps_hydrate",
  "cache": "hit", "startMs": 0, "durationMs": 0, "onCriticalPath": true }
```

**Stages** (the directive's list): `preflight`, `context`, `sandbox_allocate`, `restore`, `deps_hydrate`, `model_queue`, `plan`, `generate`, `typecheck`, `browser_qa`, `repair`, `preview_ready`, `save`, `last_good_capture`.

**Report** p50 and p90 per tier and per cache state.

**Acceptance:** p90 TTV ≤ 300 s across the benchmark suite (T1–T12 prompts), with zero runs reported as passed that did not pass.

## 8. Order of work (largest expected gain first)

1. **Measure:** `ttv_stage` events and a p50/p90 report. Without them, every later step is guesswork. Effort: small.
2. **Dependency cache:** bake the template store into the image and key it. This removes a network install from almost every first build and every cold wake. Effort: medium.
3. **Parallel start and prewarm:** take the sandbox off the critical path. Effort: medium.
4. **Compact context:** turns O(s²·c) into O(s·c) tokens, so generation gets faster and cheaper. Effort: medium.
5. **Incremental typecheck and touched-route QA during the turn.** Effort: small.
6. **Admission predictor and stage splitting:** turns "sometimes 9 minutes" into "a usable stage 1 in 5 minutes, with stage 2 queued". Effort: small, once step 1 has data.
