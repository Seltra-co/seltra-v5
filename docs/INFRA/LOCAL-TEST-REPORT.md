# Cloudflare hosting: local test report

Written 2 December 2026, against the directive in `Local-test.md` section 13.

## 1. What was implemented

- Generated apps are built in the merchant's sandbox, stored in R2 and served by the `*.seltra.co` router Worker.
- One-click publish, update, rollback, restore, failed-build handling and version history.
- A migration tool for stores still on Vercel.
- Dashboard: publish progress screen, version history, "Viewed/Edited" times.

## 2. What was preserved

The builder, agents and merchant experience. Vercel-hosted stores keep working through the same router.

## 3. What changed

Hosting provider (`PUBLISH_PROVIDER=cloudflare`), one additive database migration (`20261201000000_cloudflare_hosting`), the router, and the fixes listed in section 9.

## 4. Automated tests

| Suite | Result |
|---|---|
| Backend | 313 passed, 61 skipped |
| Frontend unit | 127 passed |
| Frontend type check and production build | pass |
| Core server | 16 test files pass (the git tests need a longer timeout on a busy machine) |
| Core blueprint and prompt tests, type check | 104 passed, pass |
| Router | 27 passed |
| Sandbox gateway | 24 passed |

The full Core test suite was not run.

## 5. Applications generated and published

| Test | App | Vertical |
|---|---|---|
| A | Kente & Co | online store |
| B | Ledgerline | sales dashboard with sign-in |
| C | Trotro Rush | canvas game |
| D | Kente Court | booking app with a database |
| Final | Orbita Launch Systems (fictional) | multi-page company site, live at `orbita-launch-systems.seltra.co` |

Test projects A to D have since been deleted to free project slots.

## 6. Timings

| Step | Measured |
|---|---|
| First build | about 10 to 14 minutes (Orbita: first preview 7.5 minutes) |
| Publish, click to live | 47 to 56 s |
| Publish an update | 52 s and 81 s |
| Rollback | 15 to 20 s |
| Restore forward | 15 to 35 s |
| Publish after fixing a failed build | 53 s |
| Small edit | 33 s (84 s before the fix; Lovable about 35 s) |
| Publish request acknowledgement | about 16 s (**target under 2 s**) |

## 7. Browser results

Passed: all routes and deep links at phone and desktop width, filters, toggles, forms with validation, charts, CSV export, gameplay and local high score, a real booking stored in the database, styled 404 pages.

Not done: a real sign-up on the live Orbita site (the automation's permission check blocked submitting it).

## 8. Performance (Orbita, live)

- Home answered in about 0.3 s from Accra.
- Brotli/zstd compression on assets; hashed assets cached for a year; ETag revalidation returns 304.
- 15 photos, 1,033 KB in total, largest 127 KB.

## 9. Security and reliability

Verified:

- HTTP redirects to HTTPS; HSTS and `nosniff` set.
- No secrets or source maps in published bundles.
- App data keys are limited per collection; visitors cannot read bookings.
- Source repositories are private; R2 refuses anonymous access.
- Duplicate publish requests become one deployment; concurrent publishes are refused.
- A failed build leaves the live site unchanged and offers Fix and Retry.

Found and fixed: deleted projects stayed online; unknown store addresses showed an invented shop; concurrent saves showed "Needs attention"; the launch screen reported "live" for a failed publish; the publish panel stayed on "Checking status…" after a first build; the home page had no ETag.

Dependencies: non-breaking security upgrades applied to the frontend, backend, Core server and sandbox gateway, using only versions at least 14 days old (see section 10).

## 10. Remaining limitations

- A reload or lost connection during a build can leave the screen on "Thinking" and block publishing for up to 15 minutes.
- Publish acknowledgement misses the 2 s target.
- Home HTML is now served uncompressed (about 3 KB), the price of keeping its ETag.
- Dependency alerts (on 2 December the Core runtime, scaffold, tagger, fixture and benchmark alerts were dismissed as accepted or unused; reopen them in GitHub if that changes):
  - Core runtime (`seltra-web/core`): not upgraded. It feeds the sandbox image and needs its own tested rebuild.
  - Backend and Core server: the rest need major upgrades (NestJS, Express, Prisma).
  - Frontend: `zod` needs a major upgrade; the `cross-spawn` fix (also in the backend, a development tool) was only days old and is waiting.
  - Test fixtures and benchmarks make up most of the count and never run in production.
- The app scaffold's dependencies were not updated.
- Deleting a missing app record answers 404 before the permission check.

## 11. Cost without startup credits

From `CLOUDFLARE-HOSTING.md` section 8 (prices read 1 December 2026, re-check before relying on them): Workers Paid $5/month; at 1,000 apps about $0.45/month of R2 storage and a few dollars of reads; builds about $0.01 to $0.03 each when a fresh container is needed. Hosting at 1,000 active stores is in the low tens of dollars a month, excluding AI usage. Billing alerts are not configured yet.

## 12. Migration

Done on 2 December: all 7 remaining stores moved from Vercel to Cloudflare through production Core. Checked afterwards: each answers 200 with the same page title, renders in a browser, and is recorded in the production database as `LIVE` on `cloudflare` with no publish lock. The previous Vercel route of each is kept as `routes/<slug>.prev.json`.

- `act-as-world-project` failed once ("build environment could not be prepared") and succeeded on retry; the site stayed up.
- `vespera` reported "unknown" because the job status lives in Core's memory (likely a redeploy mid-run); the migration itself completed.
- Rebuilt JavaScript bundles are about 6 to 10% larger than the Vercel builds. Cause not established.

## 13. Cutover plan

Done: backend and Core deployed, migration applied, 7 stores moved.

Remaining:

1. Publish, update and roll back one test store in production.
2. Watch the migrated stores for 7 days (until 9 December). Roll back a store by restoring its previous route.
3. Then delete the generated-app projects on Vercel and remove `VERCEL_TOKEN` from Core. Keep the `seltra-v5` frontend project.
4. Set Cloudflare billing alerts.
5. Rotate the production database password, which was shared in a chat session.
