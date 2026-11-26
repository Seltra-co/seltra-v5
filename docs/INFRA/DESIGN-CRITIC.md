# Seltra Design Critic

Code: `seltra-web/core/src/design_critic/`. Judges the **rendered** app (real Chromium), never just source.

## What it measures (per route, at mobile 390x844, tablet 768x1024, desktop 1440x900)
Layout (horizontal overflow, text collisions, repetitive card-grid composition, mobile navigation), typography (tiny text, line length, font families), accessibility (axe-core WCAG 2.2 AA rules, lang/title/landmarks/headings, alt text, labels, accessible names, keyboard focus indicators, reduced motion), touch targets, content (unverified social-proof claims, repeated images), functionality (uncaught/console errors, failed requests, broken images, blank page) and performance (LCP, CLS, long tasks, interaction latency, JS and image weight, lazy-loading, reserved image dimensions). Performance numbers are **lab measurements** and are recorded with their conditions; they are not field data.

## Output
Findings ranked `critical > high > medium > low`, each with dimension, route, viewport, evidence and a concrete fix; a 10-dimension scorecard (1-5) with evidence; screenshots; a Markdown/JSON report. Identity, composition and content cannot be fully judged by a machine: **they are capped at 4 until a visual (vision-model) review is recorded**, and the report says so.

## Where it runs
1. **In the build pipeline.** The generated-test evidence fixture (`@seltra-visual-evidence`) runs the same in-page checks (`browser_checks.txt`); the host validates them and `experiment_verification` converts medium+ findings into the existing critique/RepairPlan flow (3-iteration cap enforced by the host).
2. **Standalone:** `cd seltra-web/core && npx vite-node src/design_critic/cli.ts -- --url <url> --routes / /products --out <dir> [--before before.json] [--vision]`. Use it for benchmarks and before/after evidence. (`--vision` needs `SELTRA_ENGINE_URL` and `SELTRA_ENGINE_API_KEY`.)
3. **Bounded repair:** `critiqueRepairLoop` stops when nothing high/critical remains, at the iteration cap (hard ceiling 5), when a repair makes no improvement, when the same top issues repeat, or when a repair fails. Remaining issues are returned, never dropped. The repair brief tells the agent to fix only the listed issues and never to change the merchant's approved brand direction.

## Tests
`findings.test.ts` (pure logic) and `critic.integration.test.ts` (real Chromium against a flawed page and a fixed page: asserts the specific defects are found, the clean page has no high findings, and the loop converges with a before/after scorecard).
