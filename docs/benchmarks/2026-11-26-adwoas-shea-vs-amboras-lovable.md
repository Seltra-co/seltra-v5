# Benchmark: Adwoa's Shea (Seltra, art-direction block) vs Amboras and Lovable

Date: 2026-11-26. Machine was idle apart from the stack. Evidence is a manual review of the dashboard preview pane at about 1280 px wide (desktop hero and the first rows of the range). **Not covered:** mobile 390 px, product page, cart, checkout, critic run, axe and performance numbers. Scores below are provisional and capped by that.

## References inspected
- Amboras `/examples` (live, 2026-11-26): Howl & Honey (pet), Grain & Glass, Ironjaw & Co., The Paper Owl, Tideform, Grove & Glass, Northline, Nord & Steel, Mill & Motion. Every example is shown as a **product page**, each with a vertical-specific feature.
- Lovable `/templates` (227 templates, live): each card is named by its working feature (hover-reveal images with parallax hero, dual-image cards with saved wishlist, weekly stops with live catering pricing).
- Lovable community page is events only; the templates gallery was used for project examples.

## What the references do that we should match
1. A vertical signature module (subscription cadence and delivery-day picker, spec sheet with units, themed box chooser, size and fit guide).
2. A distinct type voice and palette per brand, built from the product photography.
3. Product-page depth: gallery thumbnails, grouped option selectors, price, delivery or stock line, sticky add-to-cart.
4. Specific copy (place, day, process) instead of adjectives.
5. Imagery that matches the product, with a consistent art direction.

## Test
Prompt: "Build an online store for Adwoa's Shea, a handmade shea butter and black soap brand in Kumasi, Ghana ... monthly refill subscription. Warm, earthy and premium, mobile-first." Questionnaire answered with Seltra's picks. Project: Adwoa's Shea, run 0da0d291.

## Observed
| Dimension | Score (1-5) | Evidence |
|---|---|---|
| Visual identity | 3 | Cream and terracotta palette, high-contrast serif display with sans body, "Kumasi, Ghana" eyebrow. Coherent and brand-appropriate. Capped at 3: the hero image is unrelated to the brand. |
| Composition | 3 | Split hero (headline left, image right), announcement bar, "The range" grid with "View all 11 products". Competent, close to the generic hero-then-grid pattern; signature module not seen on the homepage. |
| Typography | 4 | Clear hierarchy, readable line length, letter-spaced eyebrows. |
| Color | 4 | Warm neutrals with one accent. The orange image panel clashes with the terracotta accent. |
| Content | 3 | Specific headline ("Shea butter, whipped by hand") and Kumasi workshop copy, refill plan in nav and announcement bar. |
| Imagery | **1** | The hero and all visible product cards use one stock photo of a "Gel Facial Cleanser" (Ela De Pure) on orange; a bestseller card shows black-and-white firewood. Wrong product, repeated 11 times, a third-party brand label visible. |
| Components / states | not assessed | |
| Responsive | not assessed | |
| Accessibility | not assessed | |
| Performance | not assessed | |
| Functionality | not assessed | |

Versus references: typography and palette are at reference quality; imagery is far below it (Amboras and Lovable use product-accurate, consistent photography); signature module and product-page depth were not verified.

## Findings
1. **Image generation was broken (root cause found).** The sandbox calls `POST /v1/images/generations` on the model gateway; the gateway only served `/v1/models` and `/v1/chat/completions`, so every call returned 404 (`gateway_404` in `C:\sw\logs\gateway.log`) and the agent fell back to unrelated stock photos. **Fix written:** `handleImageRequest` in `core/server/src/main.ts` (Workers AI `@cf/black-forest-labs/flux-1-schnell`, OpenAI-shaped response, `AI_MODEL_IMAGE_GEN` override). tsc clean; the upstream call returns 200 directly. **Not yet verified end to end:** needs a gateway restart and a fresh build. Credits are not metered for image calls yet.
2. Preview pane in the dashboard kept cycling "Restoring preview - attempt 1" and the thread stayed on "Starting your preview / Thinking" after the run had settled (`run_budget_settled`, 3 calls, 37 credits). Not investigated.
3. The "1 Issue" badge in the dashboard was not opened.
4. The new art-direction block took effect on typography, palette and copy; whether it produced a signature module and product-page depth is still unmeasured.

## Next
Restart the stack to load the image route, delete this project, rebuild the same prompt, then run the design critic at 390/768/1440, check the product page, score all ten dimensions and compare with Amboras Grove & Glass and Lovable's homeware template.


---

# Retest after the image fixes, and the same prompt built in Lovable (2026-11-26, late)

Single sample per tool, desktop only. Seltra project run `ac22d85f`; Lovable project "Adwoa's Shea Studio" (owner's free account). The Seltra file tree was not inspected this round, and mobile was not checked on either tool, so nothing here supports a "99.9% match" claim.

## What changed in Seltra
- Root cause of the wrong photos was NOT the gateway: blueprint photos came from an Unsplash search that used only the first four words of each image brief. `backend/src/builder/stock-image.ts` now generates each image from the whole brief with Cloudflare flux-1-schnell first and falls back to stock (6 jest tests).
- Result: the hero is now an on-brand generated photo (shea jars, black soap, dropper bottle on terracotta) instead of another brand's cleanser. Still wrong: the same jar photo appears on two product cards (8 products, 6 images), and generated jar labels carry text.
- Duplicate prompt bubble after plan approval fixed (`page.tsx`, approval no longer re-adds the user message).
- Chat scrollbar hidden (`globals.css`, `.workbench-scroll`). Not re-checked after a hard reload.
- Gateway: `/v1/images/generations` route added, and the image tool authenticates with the tenant engine key, so the route now also accepts it (`tenant_runtime_supervisor.ts getByEngineApiKey`). **Not live yet:** the running gateway still has the old code (18 `TOKEN_MISMATCH` rejections seen); needs a stack restart.
- Chat thumbnails "Preview unavailable": the media handler looked only in `.dyad/media`; fallback to `public/assets` added in core. **Needs a sandbox image redeploy.**

## Side-by-side (same prompt, Lovable given the stack constraint)
| Area | Seltra | Lovable |
|---|---|---|
| First impression | Warm cream and terracotta, serif display, generated product hero | Editorial hero of hands whipping shea in a calabash, serif plus italic, stronger sense of place and people |
| Imagery | 6 images for 8 products, repeats, some label text, thumbnails not visible in chat | 8 products each with its own photo, plus a lifestyle hero; images shown inline in chat while it works |
| Signature feature | "Shea Ritual Club" subscription page | Monthly refills page, basket, pickup or delivery checkout |
| Checkout | Not inspected | WhatsApp order message (asked the merchant, default pick), total in cedis |
| Verification | "Browser QA: unavailable, sandbox image has no browser" | Ran a test order on a phone-sized screen and checked the WhatsApp message and total |
| Honesty | Not reviewed | Listed made-up values (prices, GH₵20 delivery fee, 10% refill saving), flagged an 11-digit phone number, kept the constraint conflict visible ("runs on TanStack Router, fixed here") |
| Code layout | Not inspected | `src/routes/*` with per-route SEO meta (title, description, og), `data/products.ts` and `data/site.ts`, `components/ui/*`, `hooks`, `lib`, `test/`, `.lovable/project.json`, one named asset per product |
| Stack | Vite + React (ours) | Vite + TanStack Router (platform-fixed; it declined react-router) |
| Time and cost | about 12 min from prompt, 388 credits for the build run | about 11 min, 0.80 credits plus 0.25 for images |

## Gaps to close, in priority order
1. **In-sandbox browser verification** (the biggest process gap): the agent cannot open its own app, so nothing like Lovable's phone-sized order test runs. Needs a browser in the sandbox image or an out-of-sandbox QA step.
2. **One unique, brand-specific image per product**, plus a lifestyle hero with people and context; stop repeating images (add a uniqueness check in the catalog/asset step and generate one per product, not per category).
3. **Show generated images in chat** (sandbox image redeploy for the media fallback).
4. **Transparent assumptions**: list made-up values and validate inputs such as phone numbers; keep stack-conflict notes visible.
5. **Per-route SEO meta, data/site separation, and a tests folder** in the generated code.
6. **Ask one domain-aware question that changes the build** (Lovable's WhatsApp checkout) instead of generic ones.

## Incident to know about
Lovable showed "05588756432" as the submitted answer to "Which WhatsApp number should orders be sent to?" I never typed or submitted that number; it is most likely Chrome autofill of a saved phone number or a Lovable default. It exists only inside the test project in the owner's Lovable account. Delete that project (or change the number) if it is a real number.


---

# Lovable agent stream and "is it done?" UX (observed 2026-11-26/27)

Observed on the Adwoa's Shea project (about 11 min) and a tiny "habit tracker" project (about 1 min). Same account, free plan.

## What Lovable shows, in order
1. **Your message** (collapsed after a few lines, with "Show more" and a timestamp).
2. **One-line past-tense step titles**, each collapsible, with a count ("Reviewed the project and clarified requirements +4 more"). Image steps show a thumbnail grid inline ("+4 more"). No file names or tool names.
3. **Short narration between steps**, in plain words, including honest notes ("One note: this project runs on TanStack Router, so I'll use that").
4. **Question cards** with a recommended default, a free-text option, Skip and Submit; they collapse to the answer afterwards. A "Working in the background" line shows while a question is open.
5. **One shimmering present-tense line** while working ("Thinking", "Setting up the store's colours, fonts and..."); the composer shows a stop button.
6. **The finish is unmistakable:** a plain-language closing message (what is ready, what is made up, what is still open, what it did not verify), reaction buttons (like, dislike, copy), **suggestion chips above the composer** (Fix WhatsApp number, Set real prices, Publish the store), the stop button turns into the send arrow, and a "Response ready" announcement for screen readers.
7. **Cost and time on demand:** a menu under the message shows "Working for 4m 56s", credits used and image-generation credits.
8. **No internal vocabulary anywhere:** no "agents", "lanes", "events", "retrying edit" in red.

## Why the CTO could not tell Seltra was done
- The only finish signals were a small "Completed" row inside a collapsed Technical activity list and the preview refreshing. The existing "Finished building" card appeared only when a preview iframe URL was ready.
- The thread showed "Builder agent 263 recorded events", "Agent lanes" and red "Retrying edit" rows after the work had succeeded.
- No closing message told the merchant what was live, what was assumed, or what to do next.

## What was built (frontend, this branch)
- `DoneBanner` in `RunActivityPanel.tsx`, driven by the run state (not the iframe): "Done. <app> is ready.", build time, "you can stop watching", the real browser-check result (clean, or the top findings), a primary "View your store" button and chips (Publish my store, Fix what the check found, List what you assumed, Change the look).
- Tab title becomes "<check> <app> is ready" while the tab is hidden and restores on focus.
- "Agent lanes" and per-agent event counts moved behind the debug flag; retried edits are neutral (not red) once the run completes.
- The agent's own closing message is now specified in the prompt: shop-owner language, what is live, a "Still open" list of assumed values and missing inputs.
- Not yet built: reaction buttons, a time and credits popover, suggestion chips above the composer when idle, collapsing question cards, inline image grids in step rows (the image grid exists but needs the media fix deployed).
