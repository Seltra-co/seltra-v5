# SELTRA V5 — Multimodal Experience, AI Economics & Credit System

**Implementation brief for Claude Pro**  
**Priority:** Research first → benchmark → design → implement → measure  
**Scope:** Seltra V5 desktop (web) and mobile experience, AI inference, attachments, Figma import, credits and billing  
**Non-negotiable:** Preserve Seltra's current business offerings and pricing. Optimize implementation and usage economics; do not silently redesign the commercial model.

> **Status (2026-12-08): closed.** Every item in this brief is built. Carried forward: Figma import ships in v5.1.0 (off until Figma approves the app), the 5-minute first build is not met (one live run: 609 s), and some items are **not verified** on real traffic or devices. See [BEFORE-AFTER-REPORT.md](../AI/BEFORE-AFTER-REPORT.md), sections 5 and 6, with the speed targets and the Render values. Owner decisions are in [docs/AI/DECISIONS.md](../AI/DECISIONS.md). Deliverables:
> 1. [docs/research/LOVABLE_BENCHMARK.md](../research/LOVABLE_BENCHMARK.md)
> 2. [docs/AI/SELTRA-CREDIT-ECONOMICS.md](../AI/SELTRA-CREDIT-ECONOMICS.md)
> 3. [docs/AI/MODEL-ROUTING-AND-COST-CONTROLS.md](../AI/MODEL-ROUTING-AND-COST-CONTROLS.md)
> 4. [docs/AI/MULTIMODAL-ATTACHMENTS-SECURITY.md](../AI/MULTIMODAL-ATTACHMENTS-SECURITY.md)
> 5. [docs/AI/FIGMA-FIDELITY.md](../AI/FIGMA-FIDELITY.md)
> 6. Implementation with tests and migration notes: [docs/AI/BEFORE-AFTER-REPORT.md](../AI/BEFORE-AFTER-REPORT.md), section 4
> 7. Before/after report: [docs/AI/BEFORE-AFTER-REPORT.md](../AI/BEFORE-AFTER-REPORT.md)
> 8. Owner decisions: [docs/AI/DECISIONS.md](../AI/DECISIONS.md)
>
> **Owner decision:** failed builds are **not refunded** for now; usage is charged as used. Review in Q1 2027. This replaces the refund requirement in this brief wherever it appears.

---

## 1. Mission

Improve Seltra V5 so merchants can communicate naturally, provide rich context, reproduce designs accurately, and build complete applications without unnecessary AI cost.

The objective is to reach the first **1,000 users** with:
- A strong free experience that keeps users engaged with Seltra about their business.
- A predictable, fair credit system for planning and building.
- A high-quality first build that does not run out of budget halfway through.
- Much cheaper follow-up edits and conversations.
- Fast multimodal workflows across the public landing pages and the authenticated workbench.
- Measurable inference cost, latency, build quality and runtime efficiency.

Do not begin implementation until the research and baseline steps below are complete.

## 2. Mandatory first step: benchmark Lovable in a real browser

Claude Pro must open Lovable in the browser and inspect the current product directly before changing Seltra. Use the available browser session and account access. Do not rely only on marketing pages, memory, screenshots from old releases or assumptions.

### Inspect and record

1. **Modes and composer**
   - Default/build mode, Plan mode and Chat mode (or current equivalent).
   - Mode switching, default selection, keyboard interactions, prompt composer states, send/stop/regenerate behaviour.
   - What is available in each mode and what consumes credits.
2. **Multimodal input**
   - Upload images, PDFs, documents, code, archives and other supported files.
   - Drag and drop, multiple attachments, previews, remove/replace, upload progress and error states.
   - Paste an image or file from the clipboard using `Ctrl + V` on Windows and `Cmd + V` on macOS.
   - Figma import flow and how imported designs are represented.
   - Voice input: microphone placement, permission flow, recording, live/transcribed text, cancel, retry, send and error states.
3. **Design and build fidelity**
   - Supply a design screenshot/reference and ask Lovable to reproduce it.
   - Import a Figma design if account access allows.
   - Observe how it handles typography, spacing, layout, components, assets, responsive breakpoints and interactions.
4. **Credits and billing**
   - Inspect the live pricing page and in-product upgrade modal.
   - Inspect credit balance, daily grants, monthly grants, per-message usage display, reset behaviour, paid-plan allowances and usage history.
   - Run representative simple edit, complex edit, plan and first-build prompts where possible. Record actual displayed costs.
5. **Mobile and desktop**
   - Compare composer and attachment interactions on desktop and mobile.
   - Record any differences in voice, paste, drag/drop, file picking and responsive layout.

### Research deliverable before implementation

Create `docs/research/LOVABLE_BENCHMARK.md` containing:
- Date and browser/account access limitations.
- Screens/flows inspected and reproducible steps.
- Observed behaviour versus public documentation.
- Credit and pricing facts with source links.
- Screenshots or short recordings where permitted.
- A comparison table: Lovable behaviour, Seltra current behaviour, gap, proposed Seltra implementation.
- Features that should be replicated conceptually, not copied visually or branded as Lovable.

If a feature cannot be tested because of account access, label it **not verified**. Do not invent observed metrics.

### Public benchmark sources

- Lovable pricing and credits: https://lovable.dev/pricing
- Lovable billing changes: https://lovable.dev/blog/simplifying-billing

The current public pricing page observed during preparation lists Lovable Pro at **$25/month with 100 monthly credits**. Its public examples show variable default-mode costs and a flat Plan Mode message cost. The June 2026 billing announcement describes 5 daily build credits and monthly Cloud/AI grants. These are comparison data, not instructions to copy Lovable's prices or allowances. Re-check them in the browser before implementation because plans and grants can change.

## 3. Seltra modes and product behaviour

Preserve the three-mode workflow and make the distinction obvious:

| Mode | Purpose | Credit policy |
|---|---|---|
| **Build** (default) | Build a new app or make code/design changes directly | Credit-metered |
| **Plan** | Produce a detailed, structured specification for simple or complex work | Credit-metered, lower cost than a full build where possible |
| **Chat** | Ask questions, explore ideas, get business/store advice and use commerce conversation tools | Free to the user, routed to a low-cost model/provider |

Do not rename or remove the existing modes without a strong UX reason. The default must remain Build.

### Chat mode
- Chat is the retention and daily engagement layer, not a disguised build mode.
- Let users discuss their store, business, products, marketing, operations and general questions using the available commerce context and tools.
- Do not silently execute code changes, create projects or trigger expensive build agents from Chat.
- If a user asks Chat to make a change, explain that they can move the request into Build mode; carry the relevant conversation context across.
- Use a low-cost, fast model with strict output limits and tool permissions. Select the provider after benchmarking Groq and Cloudflare options; do not assume any provider's free tier is guaranteed or unlimited.
- Add abuse controls, per-user and global rate limits, concurrency limits and provider failover.
- Chat should remain useful at 1,000 users without exposing internal provider quotas or allowing one user to exhaust shared capacity.

### Plan mode
- Produce a structured implementation plan: goal, requirements, user flows, screens, data model, integrations, design direction, edge cases, security checks, acceptance criteria and risks.
- Reuse existing project and conversation context. Do not re-read or resend the entire project on every turn.
- Allow users to refine the plan conversationally.
- A plan should be a compact durable artifact that Build mode can consume without reconstructing the conversation.
- Do not charge for internal orchestration steps separately. Meter the user-visible Plan request as one logical operation, based on measured cost.

### Build mode
- Remains the primary builder and default mode.
- Preserve existing agent orchestration, tools, build pipeline and merchant workflow unless a measured defect requires a targeted change.
- Make a preflight estimate before expensive work.
- Allocate a budget that supports a complete first build. Never knowingly start a build that cannot finish within the user's available allowance.
- If scope exceeds budget, offer a smaller viable build scope or ask the user to approve an upgrade; do not silently truncate a build halfway through.
- Follow-up edits should use a targeted change plan and only the relevant files/components, not regenerate the whole application.

## 4. Multimodal input and attachments

Improve the composer consistently across:
- Public landing/marketing entry points where users can start or preview a build.
- Authenticated workbench, including the agent page and project workspace.
- Desktop and mobile layouts.

### Supported input experience

Implement a unified attachment pipeline for:
- Images and screenshots.
- PDF and common office documents.
- Plain text, Markdown, CSV and code files.
- Figma links/files through the Figma integration.
- Other formats only when there is a safe, useful parser and a clear product need.

The UI should support:
- Click to attach.
- Drag and drop.
- Clipboard paste: `Ctrl + V` (Windows/Linux) and `Cmd + V` (macOS), especially for copied screenshots/images and supported files.
- Multiple attachments in one prompt(max at 3 to save us at this level).
- Clear previews, filenames, file type, size, upload state and remove action.
- Helpful validation errors before submission.
- Retrying failed uploads without losing the prompt.
- Reordering attachments where order affects interpretation.

Do not claim support for a format until the complete pipeline can safely parse and use it.

### Rich-context behaviour

Attachments must improve understanding, not merely appear as files in the prompt.

Examples:
- “Build this design exactly” with a screenshot or Figma source should trigger design extraction and a fidelity-focused build plan.
- A product catalogue should be parsed into structured product data, not dumped as raw text into the model.
- A spreadsheet should be summarized and mapped to the requested app's data model.
- A PDF brief should be extracted, chunked and referenced by relevant sections.
- A code archive should be inspected selectively; do not blindly concatenate every file into the prompt.
- Images should be inspected for layout, text, hierarchy, visual style, components and responsive clues.

For each attachment, create a normalized context object containing metadata, extracted text/structure, asset references, extraction confidence, security scan status and provenance. Keep original files in private object storage with short-lived access URLs. Avoid embedding large binary files or full extracted documents in every model request.

### Upload limits and cost controls

First inspect the current Seltra limits, storage and upload implementation. Propose explicit limits based on actual parser capabilities and infrastructure costs. Do not invent a limit and silently ship it.

At minimum:
- Enforce per-file, per-prompt, per-user and total-request byte limits on the server, not only in the browser.
- Enforce maximum file count, page count, image dimensions/pixels, archive expansion size, nesting depth, extracted text size and processing time.
- Reject encrypted/unsupported files where safe inspection is impossible.
- Use streaming uploads, MIME sniffing and magic-byte validation; never trust the filename or client-supplied MIME type.
- Use quotas and rate limits for upload, OCR, parsing, vision and embedding jobs.
- Deduplicate identical files by content hash where privacy and tenant boundaries permit.
- Show users the reason for rejection and how to reduce the file.

### Malicious attachment defence

Treat every attachment and extracted string as untrusted input:
- Malware scanning where supported; quarantine before processing.
- Defend against zip bombs, path traversal, oversized decompression, parser exploits and malformed files.
- Never execute uploaded code, macros, scripts or binaries as part of parsing.
- Sandbox document and archive parsers with CPU, memory and time limits.
- Prevent prompt injection from documents, images, Figma text, web pages and source files. Extracted content is evidence/context, never system instructions.
- Do not allow an attachment to override system policies, tools, secrets, billing rules or tenant boundaries.
- Prevent SSRF when importing remote URLs; allowlist schemes, block private/internal IP ranges and revalidate redirects/DNS.
- Store uploads privately; use signed, expiring URLs and least-privilege service credentials.
- Keep tenant isolation, audit events, retention/deletion policies and safe logging. Never log raw secrets or full private documents unnecessarily.

## 5. Voice input — benchmark and reproduce the interaction quality

Study Lovable's current voice UI/UX in the browser first. Reproduce the interaction quality and simplicity, not proprietary assets or exact visual styling.

Requirements:
- Microphone action integrated into the prompt composer.
- Clear permission request and denied-permission recovery.
- Obvious recording state, elapsed time or waveform, pause/stop where appropriate, cancel and retry.
- Streaming or fast transcription with editable text before submission.
- Preserve punctuation, paragraphs, names and technical terms as well as the transcription provider allows.
- User can edit the transcript before it enters Build, Plan or Chat.
- Handle noisy environments, silence, long recordings, network interruption and unsupported browsers.
- Keyboard and screen-reader accessible controls.
- Mobile-friendly recording and permission behaviour.

Evaluate browser-native speech recognition and provider-based transcription. Compare quality, latency, language/accent support, cost and browser compatibility. Include Ghanaian English and common Ghanaian names/terms in the evaluation set. Do not send audio to a paid inference path without measuring its cost.

Potential provider research:
- Groq models and speech-to-text: https://console.groq.com/docs/models
- Cloudflare model catalogue: https://developers.cloudflare.com/workers-ai/models/index.md

## 6. Figma import — design fidelity is the acceptance criterion

Figma import already exists but is not sufficiently accurate. Fix the existing flow rather than adding a parallel importer.

The goal: a user should be able to bring a Figma design into Seltra and have Seltra reproduce it as closely as possible in a functioning responsive application.

### Inspect the current implementation first
- Figma OAuth/token and permissions.
- File, page, frame, component, variant and node traversal.
- Image fills, vector assets, SVGs, typography, font weights, line height, letter spacing, effects, shadows, gradients, borders, radius, grids, constraints and auto-layout.
- Component instances, variants, nested frames, reusable styles and design tokens.
- Prototype links/interactions where available.
- Existing asset download, caching, mapping and build prompt construction.
- Known API limitations, rate limits and missing data.

### Required pipeline
1. Fetch the exact selected Figma file/page/frame and its node tree.
2. Preserve hierarchy and stable node IDs.
3. Extract design tokens, typography, dimensions, spacing, constraints and component relationships.
4. Download and map original images, SVGs and other assets; preserve aspect ratios and intended crop/fill.
5. Convert Figma layout semantics into a responsive layout model. Do not flatten everything into arbitrary absolute positioning.
6. Generate a structured design specification and asset manifest.
7. Pass that specification to the existing planning/build agents as authoritative design context.
8. Build the application.
9. Render screenshots at matching viewport sizes.
10. Compare the rendered result with Figma reference images using visual-difference and visual-critic checks.
11. Repair measurable mismatches in bounded iterations.
12. Report unsupported Figma features honestly.

### Fidelity checks
Compare:
- Overall geometry and alignment.
- Font family/weight/size/line height.
- Spacing and sizing.
- Colours, borders, shadows and radii.
- Image selection, crop and placement.
- Component hierarchy and repeated patterns.
- Responsive behaviour at the intended breakpoints.

Use pixel/image similarity as one signal, not the only signal. Preserve semantic HTML, accessibility and working interactions. Do not claim “exact” if the Figma API or browser rendering makes exact reproduction impossible; expose a fidelity report and remaining differences.

## 7. Seltra plans — preserve the current offer

Do not change Seltra's current pricing or the benefits listed below. Confirm the live upgrade modal and business policy in the code before implementation; report any mismatch instead of silently changing it.

### FREE
- 1 store or project.
- 5 AI credits daily, resetting at **00:00 UTC**.
- A monthly cap applies to daily credits; verify the intended cap against the current business policy and upgrade modal before coding.
- Conversation agent with commerce tools.
- Edit the store through chat.
- Seltra subdomain (for example, `shop.seltra.co`).
- “Powered by Seltra” badge.
- Customer and store data opted in to internal model and agent training.
- 2% per transaction.

### PRO
- 3 stores or projects.
- Capped shared AI credits sized across all projects.
- Pro Design Intelligence: chat, component edits and annotator.
- Custom domain search with managed purchase and store setup.
- Conversation agents with commerce tools.
- Advanced SEO,GEO and AEO for search and AI recommendations.
- Tier 2 support with priority.
- Remove the Seltra badge.
- Opt out of internal model training at any time.

**Known current Pro price from Seltra's existing plan context: $15/month. Do not change it.** Confirm against the live upgrade modal before touching billing code. Do not add new tiers, add-ons, top-ups, rollover promises or benefits without approval.

### Credit model principles
- Credits represent Seltra's internal cost budget, not a promise that every prompt costs the same.
- Users should see a clear estimate before expensive operations and actual usage after completion.
- Chat is free to the user and routed to low-cost inference with cost and abuse limits.
- Plan and Build consume credits.
- The first build is usually the most expensive. Subsequent edits should be much cheaper because they should touch only relevant files and reuse durable context.
- Free daily credits reset at midnight UTC. The monthly cap must prevent unlimited accumulation or exploitation.
- Pro has one shared capped credit pool across the user's three projects. Do not give each project a separate full allowance.
- Prevent negative balances, race-condition overspending, retries charged twice, and parallel jobs bypassing quotas.
- Failed operations caused by Seltra infrastructure/model errors should not unfairly consume user credits. Define explicit treatment for user-requested scope expansion and successful partial work.
- Do not charge users for internal prompt cleaning, caching, retrieval, safety checks or hidden agent calls as separate user-visible messages. Their actual inference cost must still be recorded internally.

## 8. Credit economics — measure first, then set the allowance

Do not copy Lovable's credit counts or assume a Lovable credit equals a Seltra credit. Lovable's published examples show variable cost by task complexity and a distinct Plan Mode rate. Its public billing explanation also shows daily build grants and separate monthly service grants. This supports a metered model, but Seltra's credit values must be based on Seltra's own provider and build costs.

### Instrument the full request lifecycle

For every logical user operation, record:
- User, plan, project and operation ID.
- Mode and task class: chat, plan, first build, edit, Figma import, image understanding, document extraction, voice transcription.
- Model/provider and fallback path.
- Input, output, cached-input and reasoning tokens where exposed.
- Image/audio/document units and processing costs.
- Agent/tool calls and retries.
- Build/container/verification duration and infrastructure cost.
- Credits estimated, reserved, consumed and refunded.
- Final result: success, partial success, user cancellation, provider error or Seltra error.

Do not store sensitive prompt/file content in analytics. Use identifiers, token counts and safe metadata.

### Build a cost model

Record and calculate cost per operation using actual provider invoices/pricing and usage metadata:

`true_operation_cost = inference + vision/audio + embeddings/reranking + parsing/OCR + build/runtime infrastructure + retries`

Track:
- Average, median, p90 and p95 cost by operation class.
- First-build cost versus edit cost.
- Cost by generated app type and complexity.
- Cost per active user, per merchant and per successful published app.
- Free versus Pro contribution margin.
- Provider error and retry cost.
- Cost of long-running conversations and attached files.

Do not allocate credits based only on token count if image, audio, tool or infrastructure costs are material.

### Preflight estimator and budget reservation

Before Plan or Build:
1. Classify intent and complexity using a cheap model or deterministic rules.
2. Estimate input size and expected output/tool work.
3. Estimate model and infrastructure cost using historical operation data.
4. Convert cost into Seltra credits using the internal credit-to-cost policy.
5. Reserve the estimated budget atomically.
6. Set explicit token, tool-call, time and repair budgets for the operation.
7. Execute with checkpoints and track actual cost.
8. Settle actual consumption and release unused reservation.
9. If estimate is uncertain, reserve a safe upper bound or ask the user to narrow scope.
10. Never start a build that is likely to be cut off by the user's remaining balance.

The estimator must learn from actual results. Do not use a fixed “one prompt = one credit” rule for all build tasks.

### First build versus edits

Use separate task classes and budgets:
- **First build:** larger initial budget; enough for requirements, plan, design, code, dependency install, build, browser verification and bounded repair.
- **Small edit:** minimal context, selected files and targeted changes.
- **Large edit:** scoped implementation plan and incremental changes.
- **Chat:** low-cost model, compact context and no build tools.
- **Plan:** structured output, no code generation unless explicitly requested.

Use project state and file diffs to avoid sending the full source tree to the model for every edit. Do not regenerate a complete app for a small CSS, text or component change.

### Suggested allocation methodology (not fixed credit amounts)

- Determine a maximum sustainable inference and infrastructure cost per Free user per month.
- Set the Free monthly credit cap so the worst credible usage remains within that budget, with a safety margin for retries and abuse.
- Set the Pro shared monthly credit pool so expected heavy first builds plus normal edits fit within the $15 subscription economics.
- Use observed p50/p90 costs, not best-case averages.
- Simulate cohorts of 100, 500 and 1,000 users with realistic active rates and build frequency.
- Model Free-to-Pro conversion, churn, unused credits and concurrent peak usage.
- Recommend exact Free monthly cap and Pro shared credit allowance only after the simulation. Present assumptions and expected gross margin. Do not silently change pricing or publish a new allowance without approval.

## 9. Model routing and inference cost reduction

Create/extend one provider abstraction and model router. Provider/model selection must be configuration-driven, observable and changeable without rewriting agents.

### Chat route
- Prefer the lowest-cost model that meets a measured quality threshold for business conversation, commerce tool calling and user context.
- Benchmark Groq production models and Cloudflare models, including free-eligible options where currently available.
- Use a small/fast model for intent classification, prompt cleanup, metadata extraction and simple chat.
- Escalate only when evaluation confidence or task complexity requires it.
- Apply output-token limits and concise response defaults.
- Use deterministic code for simple transformations and business calculations instead of an LLM.
- Cache safe, repeatable answers and retrieval results with tenant-aware keys.
- Free provider plans are subject to rate limits, capacity, model changes and terms. Never build the 1,000-user production plan on an unverified assumption of unlimited free inference. Maintain a controlled fallback and cost ceiling.

### Plan and Build route
- Use the lowest-cost model that passes Seltra's planning/build quality evaluations for each subtask.
- Reserve stronger models for tasks where they materially improve success: architecture reasoning, complex debugging, visual interpretation and repair.
- Use small models for classification, summarization, file routing, context selection and simple edits.
- Avoid sending every agent the same full prompt and full conversation.
- Use structured outputs and bounded tool schemas.
- Limit parallelism and retries. Stop repeated failing loops.
- Record quality and cost by model, not just token price.

### Provider research links
- Groq supported models: https://console.groq.com/docs/models
- Groq rate limits: https://console.groq.com/docs/rate-limits
- Groq speech-to-text: https://console.groq.com/docs/speech-to-text
- Cloudflare Workers AI model catalogue: https://developers.cloudflare.com/workers-ai/models/index.md
- Cloudflare Workers AI pricing: https://developers.cloudflare.com/workers-ai/platform/pricing/
- Cloudflare model catalogue includes text, vision, embeddings and speech capabilities. Verify model availability, current access tier, pricing, limits, latency and quality before selecting any model.

Do not hardcode a model merely because it is currently free. Store provider/model IDs in environment configuration and maintain a tested fallback matrix.

## 10. Workers AI — independent billing boundary

Workers AI must remain an independent provider with its own cost controls, budgets, alerts and usage reporting. Do not bundle its inference cost into the Seltra hosting credit budget or assume the startup grant pays for it.

### Cloudflare for Startups facts previously shared by Seltra
- Startup credit grant: **$10,000**.
- Programme start: **6 August 2026**; expected expiry: **6 August 2027** (12 months).
- The grant is attached to the Seltra Cloudflare account previously shared in the Cloudflare correspondence.
- The programme email described product-specific caps, including **R2 capped at $10,000** and **Workers AI capped at $50,000**; these are product limits/caps, not additional grants on top of the $10,000 credit balance.
- Domain/Registrar purchases are excluded.
- AI Gateway is excluded.
- The email also referenced access to three Enterprise domains.
- A later Cloudflare notice states that, effective **1 December 2026**, Workers AI usage is no longer covered by the startup credits and is billed separately at standard pricing to the configured payment method. No migration is required.

These are details from Seltra's previously shared Cloudflare emails. Claude must open the original emails in the available browser/mail context and verify the exact wording, effective date, covered products, caps, exclusions and account billing setup. If the original emails are not accessible, preserve this section as user-provided project context and mark email verification as pending. Do not invent or infer further eligibility.

### Required controls
- Separate Workers AI provider usage and spend from other Cloudflare products.
- Per-model, per-user, per-feature and global budgets.
- Hard monthly spend ceiling and alerts before the ceiling.
- Circuit breaker and fallback when the budget is exhausted or provider fails.
- Never silently fall back to a more expensive model.
- Track standard price even when a temporary credit or free allocation applies.
- Keep provider-level usage logs and reconcile with Cloudflare billing.
- Do not assume Workers AI's free daily allocation applies to every model. Some models require a paid Workers plan or prepaid AI Gateway credits. Check the current catalogue and pricing page at implementation time.
- AI Gateway is not covered by the startup grant according to the email; do not route traffic through it assuming the grant pays.

## 11. Anthropic / Claude context-engineering practices to apply

Study and apply the principles from Anthropic's public documentation. Do not assume Seltra uses Anthropic models or that Claude API features are available on other providers. Implement provider-neutral equivalents where possible.

References:
- Prompt caching: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- Context editing: https://platform.claude.com/docs/en/build-with-claude/context-editing
- Compaction: https://platform.claude.com/docs/en/build-with-claude/compaction
- Contextual retrieval: https://www.anthropic.com/engineering/contextual-retrieval

### Prompt caching
-- scenario: 
`The build stopped
Error: AI_APICallError: Prompt too long for Seltra builder (309714 > 261632 tokens). Reduce the prompt or select a model with a larger context window.
Technical details
Error: AI_APICallError: Prompt too long for Seltra builder (309714 > 261632 tokens). Reduce the prompt or select a model with a larger context window.
Core error

Show error details
Error: AI_APICallError: Prompt too long for Seltra builder (309714 > 261632 tokens). Reduce the prompt or select a model with a larger context window.

`
- We want to avoid issues and errors like this.
- Put stable system instructions, tool schemas, shared agent policies and stable project metadata before changing conversation content.
- Separate stable prefixes from dynamic user messages.
- Use provider prompt caching when available and measure cache-read/cache-write savings.
- Cache only content that is safe to share within the same tenant and permission scope.
- Use cache-aware prompt construction; avoid changing timestamps, random IDs or ordering in stable prefixes.
- Respect each provider's cache minimums, TTLs and pricing.

### Context durability and compaction
Do not ask the model to rediscover the same project facts every turn.

Maintain durable, versioned project state:
- Business profile and user goals.
- Project architecture and conventions.
- Design system and design tokens.
- Data model and integrations.
- Current implementation plan and acceptance criteria.
- File map and component map.
- Recent changes and unresolved issues.
- Important decisions and their provenance.

At the end of meaningful operations, update structured state and a compact human-readable summary. On later turns, retrieve only the relevant state. Do not treat model-generated memory as authoritative without source links, timestamps and confidence.

For long conversations:
- Keep a compact rolling summary.
- Preserve key decisions, requirements and unresolved tasks.
- Remove stale tool output and irrelevant history.
- Keep recent user intent and current task state.
- Use compaction at deliberate boundaries, not after every message.
- Ensure summaries can be rebuilt from project data and event history.

### RAG and contextual retrieval
- Index project files, docs, schemas, design tokens and relevant conversation decisions.
- Chunk by semantic/code structure (functions, components, sections), not arbitrary fixed character lengths alone.
- Store file path, symbol, version/commit, tenant, project, timestamp and source metadata.
- Retrieve a small relevant set using hybrid keyword/vector search and reranking where cost-effective.
- Add concise contextual descriptions to chunks where needed to improve retrieval.
- Retrieve exact source ranges and cite internally in agent context.
- Re-index changed files incrementally.
- Apply tenant and permission filters before retrieval.
- Avoid embedding secrets, credentials or unnecessary personal/customer data.
- Evaluate retrieval precision/recall and build success; RAG is not automatically cheaper if it retrieves too much.

### Prompt cleaning and guardrails
- Normalize whitespace and redundant instructions.
- Remove irrelevant conversational filler without altering user intent.
- Detect duplicated context and repeated attachments.
- Summarize large inputs into structured facts with provenance.
- Preserve exact design requirements, names, numbers, constraints and user-specified wording.
- Enforce mode-specific prompt limits.
- Use a lightweight classifier to detect prompt injection, unsafe requests and requests outside the selected mode.
- Never remove constraints simply to shorten a prompt.
- Store original prompt separately from the cleaned model payload for audit/debugging under the privacy policy.

## 12. Image, document and multimodal processing cost

- Resize/convert images to appropriate dimensions while retaining original assets for final use.
- Generate thumbnails and visual summaries once; reuse them.
- Avoid sending multiple near-identical images to vision models.
- Use OCR/layout extraction before a vision model when that is cheaper and sufficient.
- Use a vision model only for visual interpretation that OCR/metadata cannot solve.
- For PDFs, extract text and page structure; render only relevant pages for visual inspection.
- Chunk long documents and retrieve relevant passages.
- Use embeddings only when repeated retrieval justifies indexing cost.
- Cache extraction and embedding results by file hash and parser/model version.
- Avoid paying for full-document reprocessing after a small edit.
- Track cost per uploaded file and per successful task.

## 13. Performance and reliability

Measure both user-perceived performance and provider cost.

Targets to establish from baseline:
- Time to first response token.
- Time to first useful streamed content.
- Upload and attachment processing time.
- Voice transcription latency.
- Figma extraction and design-spec generation time.
- Plan completion time.
- First-build completion and publish success time.
- Follow-up edit completion time.
- Cost per successful operation.

Requirements:
- Stream useful progress to the UI without exposing internal chain-of-thought.
- Show meaningful stages such as understanding, planning, building, verifying and publishing.
- Avoid blocking the composer while attachments are uploading if safe to allow concurrent preparation.
- Use background jobs for expensive extraction and indexing.
- Make retries idempotent.
- Add cancellation and cleanup for abandoned jobs.
- Apply per-user, per-project and global concurrency controls.
- Use bounded repair loops and stop when the expected value of another retry is low.
- Keep model routing and provider health observable.

## 14. Evaluation and acceptance tests

Create a repeatable benchmark suite. Do not declare success based only on unit tests.

### Multimodal cases
- Paste a screenshot from clipboard and ask Seltra to reproduce it.
- Attach multiple images with explicit ordering and context.
- Attach a PDF brief and ask for an app based on it.
- Attach a spreadsheet/catalogue and request structured import.
- Upload unsupported, oversized, malformed and malicious test fixtures.
- Verify safe rejection, clear UI feedback and no execution of uploaded content.
- Record voice input in desktop and mobile browsers, edit transcript and submit in all three modes.
- Test permission denied, silence, network loss and retry.

### Figma cases
- Import a simple landing page.
- Import a complex page with auto-layout, components, variants and nested frames.
- Import a design with images, SVGs, typography, shadows and gradients.
- Compare output screenshots at matching viewport sizes.
- Test responsive layout and functional interactions.
- Record unsupported constructs and visual difference scores.

### Credit and cost cases
- First build with a large prompt and attachments.
- First build with insufficient remaining balance: it must not start and fail halfway.
- Small edit after a successful build.
- Repeated identical prompt and attachment to verify cache reuse.
- Long conversation to verify compaction and durable context.
- Concurrent requests to verify atomic reservation and no overspending.
- Provider failure and fallback to verify no unexpected higher-cost route.
- Daily reset at 00:00 UTC and monthly cap enforcement.
- Free and Pro users across multiple projects.
- Failed Seltra operation and release handling: unused reserved budget is released; used amounts are **not refunded** for now (owner decision, review Q1 2027).

### Quality gates
- No regression to existing agent workflow or publish flow.
- No credit deduction for hidden internal calls as separate messages.
- Every operation has estimated, reserved and actual cost.
- No build begins without sufficient reserved budget.
- Chat is useful, responsive and low-cost.
- Attachment security tests pass.
- Figma fidelity improves measurably against the current importer.
- Desktop and mobile interactions are accessible and reliable.
- Dashboard exposes cost by user, project, mode, model and provider.

## 15. Required deliverables

1. `docs/research/LOVABLE_BENCHMARK.md` — browser-first product and billing benchmark.
2. `docs/AI/SELTRA-CREDIT-ECONOMICS.md` — cost model, assumptions, simulations, proposed Free monthly cap and Pro shared allowance.
3. `docs/AI/MODEL-ROUTING-AND-COST-CONTROLS.md` — provider/model matrix, pricing, quotas, fallbacks and hard budgets.
4. `docs/AI/MULTIMODAL-ATTACHMENTS-SECURITY.md` — formats, limits, extraction, threat model and safeguards.
5. `docs/AI/FIGMA-FIDELITY.md` — importer audit, supported constructs and visual evaluation.
6. Implementation changes with tests and migration notes.
7. A before/after benchmark report with measured latency, token usage, cost and quality.
8. A concise list of unresolved decisions requiring product-owner approval.

## 16. Execution order

1. Inspect Seltra repositories, current upgrade modal, business policy, provider router, prompt pipeline, attachment pipeline, Figma importer, agent page and workbench. Record current behaviour before modifying it.
2. Open Lovable in the browser and complete `LOVABLE_BENCHMARK.md`.
3. Inspect the original Cloudflare startup emails and verify the credit/exclusion details.
4. Instrument current inference and build costs before optimization.
5. Benchmark Groq and Cloudflare model options with Seltra-specific chat, planning, coding, vision and speech evaluation prompts.
6. Design the credit estimator and simulate Free/Pro unit economics for 1,000 users.
7. Implement low-risk cost reductions first: prompt deduplication, context selection, targeted edits, caching, output limits and observability.
8. Improve attachment pipeline and security.
9. Improve voice UX.
10. Fix Figma import fidelity with visual regression tests.
11. Implement atomic credit reservation, settlement, reset and shared Pro pool.
12. Run full acceptance suite and publish before/after metrics.

Do not change the live pricing, plan entitlements, merchant data policy, training opt-in wording or customer billing behaviour without explicit approval. Do not make production billing changes before the owner reviews the cost model and acceptance report.

---

## Reference links

- Lovable pricing: https://lovable.dev/pricing
- Lovable billing announcement: https://lovable.dev/blog/simplifying-billing
- Groq model catalogue: https://console.groq.com/docs/models
- Groq rate limits: https://console.groq.com/docs/rate-limits
- Groq speech-to-text: https://console.groq.com/docs/speech-to-text
- Cloudflare Workers AI model catalogue: https://developers.cloudflare.com/workers-ai/models/index.md
- Cloudflare Workers AI pricing: https://developers.cloudflare.com/workers-ai/platform/pricing/
- Cloudflare for Startups: https://www.cloudflare.com/startups/
- Anthropic prompt caching: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- Anthropic context editing: https://platform.claude.com/docs/en/build-with-claude/context-editing
- Anthropic compaction: https://platform.claude.com/docs/en/build-with-claude/compaction
- Anthropic contextual retrieval: https://www.anthropic.com/engineering/contextual-retrieval
