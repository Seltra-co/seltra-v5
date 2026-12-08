# Figma import fidelity (Seltra v5)

Status: the existing importer was improved (no parallel importer added). Code and unit tests are done. **A live import against a real Figma file was not run**: The owner put `FIGMA_ACCESS_TOKEN` in the backend env (decision 9, 2026-12-06); it must also be set on the Render Core service. A live import through the UI is still **not verified**.

**Update 2026-12-06: per-merchant Figma sign-in.** Merchants paste a link; the first time, "Connect Figma & import" opens Figma's Allow screen in a popup and the import continues. Tokens are stored sealed per user (`figma_connections`), renewed by the backend a day before expiry, and only Core receives them (internal service channel). Backend env: `FIGMA_CLIENT_ID`, `FIGMA_CLIENT_SECRET`, `FIGMA_REDIRECT_URI` (`https://<backend>/api/v5/integrations/figma/callback`). Scopes: `file_content:read`, `current_user:read`. `FIGMA_ACCESS_TOKEN` on Core is now only a local fallback. Other merchants can connect only after Figma approves the public app.

## 1. Current flow

1. The merchant pastes a figma.com `design/` or `file/` link, or picks "Import from Figma" in either composer.
2. The web client posts it to the Core gateway, `POST /api/figma/import` (`core/server/src/main.ts`).
3. The gateway calls `retrieveFigmaReference()` (`core/src/web/figma_reference.ts`) with Seltra's single server token.
4. The result is serialised into the prompt by `referenceForPrompt()` (`core/src/web/client/figma_import.ts`). It is capped at 9,000 characters and marked untrusted.

Lovable (checked 2026-12-05) has no Figma entry in its composer "+" menu or its import dialog. It imports from Replit, Bolt, v0, Base44, Manus, a website URL or a ZIP. Figma import is a Seltra differentiator.

## 2. Audit findings and what changed

| Area | Before | After |
|---|---|---|
| Selected frame | `node-id` was ignored; the whole file was read at depth 3. | `node-id` is parsed (`12-34` becomes `12:34`, validated). Only that subtree is read via `/v1/files/:key/nodes` at depth 8. |
| Depth | 3 API levels. Text inside sections and nested auto-layout was lost. | Whole file at depth 4, selected node at depth 8, at most 20,000 layers. |
| Colours | First solid fill per **node name**. Noisy and not ranked. | De-duplicated by hex including alpha. **Named fill styles first**, then by usage. Top 24. |
| Typography | None. | Family, weight, size/line-height, letter spacing and case from TEXT nodes. Named text styles first. Top 12. |
| Spacing, radius | None. | Auto-layout gap and padding, corner radius, ranked by usage. Top 12. |
| Effects | None. | Drop and inner shadows and blurs (offset, radius). Named effect styles first. Top 6. |
| Layout | Frame names only. | Each frame shows its size, auto-layout direction, gap, padding and radius, for example "Desktop (1440x900, vertical auto-layout, gap 24, padding 64/80/64/80)". This gives the builder responsive structure instead of absolute positions. |
| Hidden layers | Included. | Skipped. |
| Rendered reference | None. | PNG renders of up to 3 top frames (`/v1/images`), listed as assets. Optional: a render failure never fails the import. Only Figma image hosts are accepted. |
| Prompt guidance | "Do not claim image assets were imported." | It tells the builder to match the tokens (named styles first) and frame layouts, and that previews are temporary references, not files to embed. |

## 3. Brief pipeline against the current state

| Step (brief section 6) | State |
|---|---|
| 1. Fetch the exact selected file, page or frame | **Done.** |
| 2. Keep hierarchy and stable node ids | Partly: page and selected node ids are kept; the frame tree is summarised, not kept whole. |
| 3. Tokens, typography, dimensions, spacing | **Done** (constraints not yet). |
| 4. Download and map images and SVGs | **Done** (2026-12-08): up to 10 photos and 10 icons are saved to `public/figma/`. Needs the sandbox deploy; **not verified live**. |
| 5. Responsive layout model | Partly: auto-layout semantics are passed; constraints and grids are not. |
| 6. Structured spec and asset manifest | Partly: `FigmaReference` JSON (tokens, frames, previews). |
| 7. Pass to planning and build as authoritative context | **Done** (existing). |
| 8. Build | Existing. |
| 9 to 11. Render, visual diff, bounded repair | **Done** (2026-12-08): the model compares a desktop screenshot with the design and repairs, at most twice. No numeric difference score. **Not verified live.** |
| 12. Report unsupported features | **Done.** `limitations[]` lists gradients, image fills, vectors, variables and prototype links. |

## 4. Known limits

- **Access:** one Seltra token reads only files that token's Figma account can open. A merchant's private file fails with "This Figma token cannot read the selected file." Fixing this needs Figma OAuth per merchant (DECISIONS.md, item 9).
- **Rate limits:** Figma's REST API limits are per token. One shared token for 1,000 users is a single point of throttling. A 429 is retried at most twice and honours `Retry-After`.
- **Vision:** previews are URLs in the prompt, not image parts. Sending them as images needs a working vision route, and prod `AI_MODEL_VISION` still points at a retired model (DECISIONS.md, item 8).
- Response cap 6 MB; 20 s timeout.

## 5. Tests

`core/src/web/figma_reference.test.ts` has 14 tests:
- URL safety, and node-id parsing including injection attempts.
- The nodes endpoint for selected frames.
- Named colour, typography, spacing, radius and effect tokens.
- Frame layout summaries and hidden-layer skipping.
- Previews: success, failure tolerance and host allowlist.
- Retries and error mapping (existing).

`core/src/web/client` tests pass unchanged.

## 6. Acceptance cases still to run (need a token and a sample file)

1. A one-frame landing page with auto-layout. Expect correct colours, fonts and spacing in the build.
2. A multi-page file. Expect pages listed and top frames previewed.
3. A private file the token cannot open. Expect a clear 403 message.
4. A huge file. Expect the size or layer cap message, not a timeout.
