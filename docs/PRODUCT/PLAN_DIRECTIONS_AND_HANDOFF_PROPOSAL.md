# Plan: two UI directions and a structured hand-off between modes

Status: **approved with amendments by the owner on 10 December 2026** (see "Approval" at the end, which overrides §3–§5 where they differ). Source: `ui-direction.md`.

Progress (10 Dec 2026): **Stage 1 done locally** (uncommitted, not deployed).
- **Backend**
  - `project_briefs` table holds append-only versions. The migration is applied to the **dev** DB only.
  - `ProjectBriefService` handles validation, optimistic `baseVersion` checks under a per-app advisory lock, exact-version approval (`BRIEF_STALE`), superseding on a later edit, hand-off of the approved version with the full selected spec, and import from the repo copy when the DB is empty.
  - The internal routes are `internal/core/brief/{get,patch,choose-direction,approve,handoff,import}`.
- **Core gateway**
  - `/api/brief/{get,patch,choose-direction,approve}`.
  - The `.seltra/brief.json` copy is written atomically, only into an **already running** sandbox, and is saved to GitHub and R2 by the existing debounced save. A copy that differs from the DB is overwritten from the DB.
- **Tests**
  - Backend: 18 tests in `project-brief.test.ts`.
  - Core: 12 tests in `brief/brief_gateway.test.ts`.
  - Full Core server suite: 241/241.
  - Live HTTP smoke test against the dev DB passed and cleaned up its rows.
- Fixed later the same day: conflict replies now keep `latestVersion` end to end (backend filter, Core error, gateway JSON). The filter fix is deployed.

**Stage 2: engine and renderer done locally** (10 Dec, uncommitted). Its live model run waits for the stage 3 cards.
- **`core/server/src/brief/directions.ts`**
  - One model call returns two directions.
  - `difference()` scores the owner's four groups: layout and section order, navigation, palette and type, and density and imagery.
  - When a pair is too alike, only the weaker direction is regenerated, at most 2 times. If they still match, it refuses with `DIRECTIONS_TOO_SIMILAR`.
  - Refine produces a new version of one direction only. "Show me another" replaces only the direction that wasn't chosen.
  - History is kept as superseded entries, within the backend's limit of 12.
- **Gateway `/api/brief/directions`**
  - It checks for a stale version before spending any model call.
  - The model call goes through the gateway's own metered `/v1/chat/completions` (`seltra-planner`) with a single-use internal token. There is no sandbox and no parallel model path.
- **Renderer**
  - `frontend/lib/plan/direction-preview.ts` builds the preview model: the merchant's real content, readable colours (WCAG AA), allow-listed fonts, and spacing from density.
  - `components/plan/DirectionPreview.tsx` draws it as plain React, with no iframe and no model HTML. It was checked visually in Chrome.
- **Tests:** 20 for directions, 4 for the internal token, and 6 node:test tests for the renderer. Full Core suite: 265/265.
- **Next, stage 3:** the dashboard cards (choose, refine, another, mobile toggle) and the "Rethink the design" gate for existing apps. Then the first live directions run against the dev stack.

Approved changes to the design below:
- **Storage:** the backend database is the source of truth for the brief: versions, approval, concurrency, dashboard access. `.seltra/brief.json` in the app repo, plus the R2 snapshot, is a synchronised durable copy. The sandbox is never the only copy.
- **Previews:** the dashboard renderer draws them from the structured spec. No model-written HTML, no sandbox, no app build.
- **Existing apps:** directions appear only on "Rethink the design".
- **Brief writes:** atomic, with optimistic version checks and explicit conflict errors.
- **Different directions:** the two directions are checked to differ in layout, navigation, palette and type, and density and imagery. The weaker one is regenerated, with a bounded retry.
- **Refine:** refining touches only the requested direction.
- **Hand-off to Build:** Build receives the exact approved brief version and the complete selected design spec, as a constraint.
- **Build → Plan:** first inspects the existing routes, components, collections and capabilities, and never rebuilds what exists.
- **Cost:** Chat and Plan create no sandbox and use no Build credits beyond the existing policy. Merchant and project context is cached.
- **Reuse:** existing persistence, gateway RPC and GitHub/R2 sync, with no parallel services. The direct Build path stays unchanged.
- **Tests:** each stage, then the browser workflow: sandbox destroy and recover, mode transitions, stale-approval rejection, and a return in a new session.
- **Scope:** no Figma import, auth, storage, project-service or payment changes. No deploy, no GitHub push, no production config or live data changes.
Scope: Core (planner tools, persistence), the dashboard builder, and tests.
Not touched: the Figma importer, and the authentication, storage, project and payment services.

## 1. What exists today

| Piece | Today | Gap against `ui-direction.md` |
|---|---|---|
| Plan for a **new** app | `write_app_blueprint` writes a blueprint: name, template, theme, one `designDirection` sentence and one `primaryColor`. Approve → Build. | Only one direction, and it is text, not visual. Nothing to compare. |
| Plan for an **existing** app | `write_plan` writes a markdown plan to disk (versioned, with status `draft`). `exit_plan` accepts only that exact version. | The dashboard's **Continue to build** sends the text prompt *"Use the plan above as the specification…"*. Build then re-reads the conversation, which is the lossy hand-off. |
| Chat → Build / Plan | The mode is sent per prompt (`requestedChatMode`). | Nothing structured carries over. Decisions live only in the chat transcript. |
| Persistence | Plans are files in the app folder. App source is saved to GitHub and R2 at the end of each turn. | Plan files are not part of the saved app, so a new sandbox loses them. |

## 2. Proposed user experience

**Plan mode, new idea (or "Rethink the design" on an existing app)**

1. The merchant describes the idea. Seltra asks at most 3 questions, and only if needed (the questionnaire tool exists).
2. Seltra shows **two direction cards side by side**. On mobile they stack, with a toggle between them. Each card has:
   - a **live mini preview**: a scaled, clickable home page in an iframe, rendered from the direction's spec (see §3), with the merchant's real name, products and photos when they exist;
   - the **layout** (for example "Full-bleed hero → category strip → 3-column product grid → story → footer");
   - the **navigation** (for example "Top bar: Shop · Collections · Our story · Cart" or "Sticky bottom bar on mobile");
   - the **rationale**, in two sentences written for the merchant ("Large photography sells the craft; fewer, bigger products feel premium");
   - its palette and typography swatches.
3. The actions under each card:
   - **Choose this**.
   - **Refine…**, which takes free text such as "warmer colours, bigger buttons". It returns a new version of that card only.
   - **Show me another**, below both cards, replaces the direction not chosen.
4. After **Choose this**, Seltra writes the implementation plan and shows the **Plan summary card**:
   - the requirements, as a checklist;
   - the chosen direction, as a thumbnail;
   - what will be reused from the dashboard (Products, Orders, Seltra Payments, Customers…);
   - data, sign-in and roles;
   - the acceptance criteria;
   - the open questions.
   The merchant can edit any line inline.
5. **Approve and build** is the only way Plan starts Build. It sends the approved brief version, not a text prompt. Approving an older version than the one on screen is refused ("The plan changed. Review the current version").

**Other transitions**

| From → to | Rule | What carries |
|---|---|---|
| Chat → Plan | Allowed | The original request plus the facts Chat agreed (see §3) |
| Chat → Build | Allowed directly, with no Plan step | The brief, when one exists; otherwise the prompt as today |
| Plan → Build | Only after **Approve and build** | The exact approved brief version |
| Build → Chat | Allowed. Chat never edits files (Ask mode is read-only and unmetered today) | The brief, read-only |
| Build → Plan | Allowed | The current brief, plus what is built now (routes, collections, capabilities in use), so nothing is re-asked |

## 3. Data contract

One **Project Brief** per app. It is versioned and append-only, and stored in the app at `.seltra/brief.json`. That puts it under the same GitHub and R2 durability as the source, so a new sandbox or a return visit has it. The backend keeps a mirror of the latest approved version on the project, so the dashboard can show it without the sandbox running.

```ts
type ProjectBrief = {
  schemaVersion: 1
  version: number                    // +1 on every change; never rewritten
  status: 'draft' | 'approved' | 'superseded'
  updatedAt: string
  updatedBy: 'merchant' | 'seltra'
  origin: { request: string; mode: 'chat' | 'plan' | 'build'; chatId?: number }
  conversationFacts: string[]        // short, explicit decisions from Chat (not a transcript summary)
  requirements: { id: string; text: string; agreed: boolean }[]
  directions: DesignDirection[]      // the 2 shown (plus earlier ones, marked superseded)
  selectedDirectionId?: string
  reuse: Array<'products' | 'orders' | 'payments' | 'customers' | 'bookings' | 'files' | 'email' | 'sign_in'>
  data: { collections: { name: string; fields: Record<string, string>; access: string }[] }
  auth: { required: boolean; methods: string[]; roles: { name: string; can: string[] }[] }
  integrations: string[]
  acceptanceCriteria: { id: string; text: string }[]
  openQuestions: { id: string; text: string; answer?: string }[]
  constraints: string[]
  approved?: { version: number; at: string; by: string }
}

type DesignDirection = {
  id: string; version: number; name: string            // "Modern editorial"
  rationale: string                                    // 1–2 sentences, merchant language
  layout: string; navigation: string
  palette: { background: string; surface: string; text: string; primary: string; accent: string }
  typography: { display: string; body: string }        // from an allow-list of web fonts
  density: 'airy' | 'balanced' | 'compact'
  imagery: 'full-bleed photo' | 'product cutouts' | 'illustration' | 'minimal'
  sections: Array<{ kind: SectionKind; note?: string }> // ordered home-page sections
}
type SectionKind = 'hero-editorial' | 'hero-split' | 'hero-offer' | 'category-strip' | 'product-grid'
  | 'product-carousel' | 'promo-banner' | 'story' | 'testimonials' | 'menu-list' | 'booking-cta' | 'faq' | 'footer'
```

**Why a spec and not generated code:** the previews are drawn by one renderer in the dashboard, from the section kinds plus the palette and fonts. That makes them:
- **instant**: no build and no sandbox;
- **cheap**: one small model call returns two JSON directions;
- **comparable**: the same content in two treatments;
- **safe**: no model-written HTML is run.

The chosen spec becomes the design input to Build, which writes the real app.

**Core tools**
- `propose_design_directions(count = 2, replaceId?, refine?)` writes `directions` and returns them for the cards.
- `update_project_brief(patch)` is the only way the model changes the brief. Each call creates a new version.
- The existing `write_plan` and `exit_plan` stay. `exit_plan`'s exact-version gate moves to the brief version.

**Gateway RPC:** `brief:get`, `brief:patch` (merchant edits), `brief:choose-direction`, and `brief:approve { version }`. `brief:approve` is refused when `version` is not the latest. The dispatch for Plan → Build carries `handoff: { briefVersion }`. The build prompt is given the brief as structured context instead of "the plan above".

## 4. Delivery steps (each one testable on its own)

1. Brief schema, versioned file store, and the gateway RPC. Unit tests cover versioning, exact-version approval and the durability round trip.
2. `propose_design_directions` and the preview renderer, with fixture tests: two directions must differ in layout, palette and type.
3. The dashboard cards: choose, refine, another, and mobile behaviour.
4. The Plan summary card and **Approve and build**, which sends the structured hand-off.
5. Chat → Plan facts, and Build → Plan context.
6. The browser workflow end to end: idea → two directions → refine one → choose → approve → build. Then Build → Chat → Plan without being re-asked.

Estimate: about 2–3 focused days. Credits used per Plan: one directions call, plus one plan call as today.

## 5. Decisions needed

1. **Store the brief in the app repo (`.seltra/brief.json`)?** This is the recommendation. The alternative is the backend database only.
2. **Mini preview drawn by a dashboard renderer from the spec?** This is the recommendation. The alternative is a model-generated static HTML page per direction: slower and less consistent, but freer.
3. **Directions for existing apps?** Show them only on "Rethink the design" (the recommendation), or in every Plan turn.



-------------------
## Approval
I've reviewed Claude's proposal. **I recommend approving it, with a few important amendments.** The overall architecture is sound, and it addresses the two gaps we identified: meaningful visual planning and reliable context transfer between modes.

However, there are some decisions I would make differently to protect Seltra's architecture, reliability and future scalability.

## **1. Decisions on Claude's three questions**

**Decision 1: Where should the Project Brief live?**

Approve with amendment

**Use the backend database as the source of truth, with a durable copy in&#x20;**`.seltra/brief.json`**&#x20;in the app repository.**

The database should manage versioning, approvals, concurrency and dashboard access. The repository copy should provide portability, recovery and continuity when a sandbox is recreated.

R2 can retain the corresponding durable snapshot where appropriate.

Neither the sandbox filesystem nor GitHub alone should be the only authoritative record.

**Decision 2: How should previews be rendered?**

Approve

Use a dashboard renderer that generates previews from structured design specifications.

This is the better approach because it is faster, cheaper, safer and produces consistent comparisons. Do not execute model-generated HTML inside preview iframes.

The renderer should support responsive layouts and realistic merchant content without creating a sandbox or running a full build.

**Decision 3: When should existing apps receive directions?**

Approve

Only when the merchant explicitly selects **Rethink the design**.

Normal planning for an existing application should preserve its current design unless the merchant requests a redesign. This avoids unnecessary model calls and accidental changes to working applications.

## **2. Five amendments I want before implementation**

These are important additions to Claude's proposal.

**A. The brief must be concurrency-safe.**

If the merchant edits a requirement while Seltra is preparing a build, the older version must not silently overwrite the newer one.

Use optimistic version checks, atomic writes and explicit conflict handling.

**B. Design directions must be genuinely different.**

Do not allow the model to return two cards with different names but essentially identical designs.

Validate differences across:

- Layout and section arrangement.
- Navigation structure.
- Palette and typography.
- Visual density and imagery.

If the directions are too similar, regenerate the weaker direction within a bounded retry.

**C. The selected design must survive the transition into Build.**

The Build agent must receive the complete selected design specification, not merely its name or thumbnail.

It must use that specification as an implementation constraint while retaining the freedom to make the application functional and responsive.

**D. Existing applications must be understood before planning.**

When moving from Build to Plan, Seltra should inspect the current application's routes, components, collections and capabilities.

It must not propose rebuilding functionality that already exists or unnecessarily replace working parts of the application.

**E. Keep the experience fast.**

The proposal estimates two model calls per Plan session. That is reasonable.

However:

- Do not create a sandbox for generating design directions.
- Do not run a full application build to produce previews.
- Cache reusable merchant information and project context.
- Do not regenerate both directions when only one needs refinement.
- Do not consume Build credits for ordinary Chat or Plan interactions unless the existing credit policy explicitly requires it.

## **3. One architectural detail I would change**

Claude proposes:

`.seltra/brief.json`

I support this as the repository representation, but I would not make the app repository the sole source of truth.

The architecture should look like this:

**Chat / Plan / Build**

User interactions and mode transitions

**Project Brief Service**

Versioning · Validation · Approval · Conflict control

**Backend Database**

Authoritative state

**App Repository**

`.seltra/brief.json`

**Build Orchestrator**

Receives exact approved brief version and selected design

This ensures that even if the sandbox disappears, the merchant can still retrieve the latest approved brief from the dashboard.

## **4. My final instruction to Claude**

I would send this as the approval:

I've reviewed the proposal. I approve the overall direction and the three product decisions, with the following amendments.

1. **Project Brief storage:** Use the backend database as the authoritative source of truth for versioning, approval, concurrency and dashboard access. Maintain `.seltra/brief.json` as a durable repository copy, synchronised safely with the backend. The sandbox filesystem must never be the only copy.
2. **Visual previews:** Proceed with the structured-spec dashboard renderer. No model-generated executable HTML, no sandbox creation and no full application build for previews.
3. **Existing applications:** Only show two design directions when the merchant explicitly selects "Rethink the design". Ordinary planning must preserve the existing design.

Additional requirements:

- Make brief updates atomic and concurrency-safe.
- Validate that the two directions are meaningfully different.
- Refine or regenerate only the requested direction.
- Pass the complete selected design specification and exact approved brief version to Build.
- Inspect existing application capabilities before planning changes to an existing app.
- Preserve existing working functionality and avoid duplicating merchant dashboard capabilities.
- Keep Plan and Chat efficient. Do not create sandboxes or unnecessarily consume Build credits for planning and conversation.

Before implementation, inspect the existing persistence, gateway RPC, project and GitHub/R2 synchronisation architecture. Reuse existing infrastructure wherever possible rather than introducing parallel services.

Proceed in the proposed incremental delivery stages. Test each stage, followed by the complete browser workflow, including sandbox destruction and recovery, mode transitions, stale approval rejection, and returning to a project in a new session.

**Scope restrictions remain unchanged:** Do not touch Figma import, authentication, storage, project services or payment services. No production deployment, GitHub push, production configuration changes or live merchant data changes.

Do not mark this complete until the browser workflows and relevant automated tests have actually passed.

## **5. My overall assessment**

Recommended: Approve with amendments

Claude's proposal is a good foundation. I particularly like the decision to render visual directions from structured specifications rather than generating two separate applications.

One final point: **do not let this feature become another source of instability in the existing Build workflow.** Implement and test it independently, preserve the existing direct Build path, and only then integrate the structured hand-off.

The objective is not simply to give Seltra a Plan mode. It is to make sure that when a merchant explains an idea, chooses a direction and approves it, Build understands exactly what was agreed and executes it without losing context.
