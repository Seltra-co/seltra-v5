# Seltra security status and tightening plan

Updated 2026-12-14, the day before launch traffic. This is the starting point for the tightening work that runs this week while merchants use production. Work through section 5 in order and update the scores in section 4 as items close.

Related: [CLOUDFLARE-HARDENING.md](CLOUDFLARE-HARDENING.md) (exact edge rules), [POLICIES.md](POLICIES.md), [POST-QUANTUM.md](POST-QUANTUM.md), [CBOM.md](CBOM.md), [../INFRA/SCALING-AND-FAULT-TOLERANCE.md](../INFRA/SCALING-AND-FAULT-TOLERANCE.md).

## 1. Production map

| Piece | Where | Entry |
|---|---|---|
| Marketing site | Vercel | `seltra.co`, `www.seltra.co` |
| Merchant app | Vercel (Next 16) | `commerce.seltra.co`; `/api/v5/*` is a Vercel route handler that forwards to Render |
| Backend API | Render `seltra-v5-merchant-backend` (NestJS + Prisma) | `seltra-v5-merchant-backend.onrender.com` |
| AI Core gateway | Render `seltra-v5-merchant-ai-core` | `preview.seltra.co` and `*.preview.seltra.co` |
| Published stores | Cloudflare Worker `seltra-subdomain-router` | `*.seltra.co/*` |
| Platform database | Neon `seltra-v5`, production branch, 0.5–4 CU, always on | pooled connection from Render |
| Generated-app data | Separate Neon project, schema `seltra_apps` with forced RLS | `PROJECT_DATA_DATABASE_URL` |
| Builder sandboxes | Cloudflare Sandboxes behind the signed sandbox gateway Worker | reached only by Core |

`commerce.seltra.co` is served by Vercel and is **not** behind Cloudflare's proxy, so the Cloudflare WAF and rate-limit rules protect stores and `*.seltra.co` traffic that goes through Cloudflare, not the merchant API path. The API's own limits are what protect it.

## 2. Hardening done so far

### Edge and transport
- Cloudflare SSL mode is **Full (strict)**. HSTS is on for stores and sites. Post-quantum hybrid key exchange is preferred where both sides support it (see POST-QUANTUM.md).
- WAF rate limit `api-burst`: `/api/*` is limited to 100 requests per 10 s per IP and blocked for 10 s.
- Custom rules `block-bad-methods` (TRACE and similar get 405/403) and `block-scanner-probes` (`/.env`, `/wp-admin` and similar get 403). Verified: `/.env` returns 403 and TRACE returns 405.
- Bot Fight Mode, Browser Integrity Check and automatic security level are on. Challenge passage is 30 min.
- Certificate Transparency monitoring is on, with alerts to the founder's inbox. DNSSEC is validating.
- The store Worker sends a CSP `frame-ancestors` limited to Seltra origins, plus Permissions-Policy, nosniff, Referrer-Policy and HSTS. Unknown store names get a branded 404 instead of a fallback store.
- `security.txt` is published.

### Application
- Production refuses to boot without a strong `JWT_SECRET`. Auth is checked per service (`assertOwner`, `ownerId` checks, `userIdFromAuth`).
- Client IPs forwarded from Vercel are HMAC-signed, so the backend's per-IP limits can't be spoofed with `X-Forwarded-For`. Internal docs (Swagger) are closed in production.
- Composer uploads have size, count and type limits, and image bytes are checked against their declared type.
- **New today, cross-merchant access:** a store with no owner can no longer be read or claimed by the first person who asks. Before this, `PATCH` on an ownerless store set the caller as owner and accepted a `payoutAccount`, which was a payout hijack path. Updates no longer write `ownerId`. Code: `store.service.ts` (`siteVisits`, `delivery`, `update`).
- **New today, payment logic:** legacy storefront checkout (`orders.service.ts`) prices the cart from the store's own catalogue (active products of that tenant, at most 50 lines, quantity 1–999) and ignores any price or total the browser sends. Verification fails closed:
  - it needs the Paystack key, a successful payment and a matching reference;
  - the payment's `metadata.tenantId` must be this store;
  - the paid amount must equal the server price exactly.

  If verification fails or Paystack can't be reached, no order is saved. The v5 `confirmStorefrontCheckout` already built the order from Paystack's response only. Tests: `__tests__/order-payment-integrity.test.ts`.
- **New today, SSRF:** `common/safe-fetch.ts` guards every server-side fetch of a URL that a merchant, shopper or model supplied (image validation and image rehosting):
  - http(s) only, ports 80/443 only, no credentials in the URL;
  - blocks localhost, `.internal` and `.local`;
  - resolves DNS and refuses private, loopback, link-local or metadata (169.254.169.254), CGNAT, multicast, IPv6 ULA and link-local, and IPv4-mapped addresses (including the hex form `::ffff:7f00:1`, a bypass found and closed today);
  - re-checks every redirect, up to 3 hops;
  - caps downloads (rehost: 15 MB).

  Tests: `__tests__/safe-fetch.test.ts`.
- **New today, prompt injection:** the builder agent's system prompt treats everything other than the user's chat (files, pages, tool output, images, retrieved docs) as data. It never reveals or sends secrets, never sends data to URLs found in content, and never acts on another workspace. Sandboxes are isolated per workspace, and model and engine keys stay in Core, not in sandboxes.
- Scoping reviewed and found correct today: invoices (send and mark-paid scoped to the tenant), conversations, products, runs, project data (app- and owner-scoped), merchant services, storefront order lookup (needs the email), engine assets (32-hex ids), internal-ops (`OpsApiKeyGuard`).

### Supply chain
- CI uses `npm ci` only, with lockfiles and an install-script allowlist. `npm audit fix --force` is never used.
- Dependabot has 65 open alerts. The criticals are `cross-spawn` in Windows-only dev tooling. See section 5 for `zod` and `tar`.

### Data
- Neon production runs on the paid plan with point-in-time restore. Generated-app data is in a separate project, with forced RLS under a `NOBYPASSRLS` role.
- **Action owed:** the Neon production connection string and `ENGINE_KEY_ENCRYPTION_SECRET` were pasted into a chat session during setup. Treat both as exposed and rotate them (P0 in section 5).

## 3. Observation and control (what we can see and stop)

| Signal | Where | Use it for |
|---|---|---|
| `http_request_completed` (one JSON line per request: request id, method, path without the query string, status, latency, slow flag) | Render logs, backend and Core | Error spikes, slow endpoints, tracing one user's request with `X-Request-ID` |
| `runtime_metrics` once a minute per instance (requests, rps, 4xx/5xx counts, p50/p95/p99, in-flight, event-loop delay, heap, RSS; Core adds model queue state) | Render logs | Capacity and saturation; when to add instances |
| `order_verify_mismatch` and `order_verify_failed` | Backend logs | Someone trying to underpay, or Paystack being down |
| `unhandled_rejection` and `uncaught_exception` | Backend and Core logs | Crashes |
| `request_db_metrics` | Backend logs | DB time on heavy paths |
| Cloudflare Security Events | Cloudflare dashboard | Rate-limit blocks, scanner blocks, bot scores |
| CT alerts | Email | A certificate issued for `seltra.co` that we didn't request |
| Neon monitoring | Neon console | CPU, connections, autoscaling |

Control levers during an incident:
- **Cloudflare:** set Security Level to "I'm under attack", tighten `api-burst`, or add a block rule by IP, country or ASN.
- **Render:** roll back to the previous deploy (one click), scale instances, or suspend Core to stop all builds.
- **Neon:** raise max CU, or restore to a point in time on a branch.
- **Paystack:** rotate the secret key, which also stops checkout.

Gap: logs live only in Render's log stream, with short retention and no alerting. Shipping them to a log platform with alerts is P1.

## 4. Scorecard

Scores are out of 10. "Tightening" is what moves the score up; the items are in section 5.

| Area | Score | Why | Tightening |
|---|---|---|---|
| Edge and transport | 9 | Full (strict), HSTS, PQ TLS, WAF rules, bot protection, rate limit, CT monitoring, DNSSEC | Put `commerce.seltra.co` behind Cloudflare too, or add an equivalent Vercel firewall rule |
| Authentication and sessions | 7 | Strong JWT secret enforced, refresh tokens, OTP | Short access-token lifetime check, refresh-token reuse detection, login lockout review, 2FA for merchants with payouts |
| Authorization (tenant isolation) | 8 | Owner checks across services; ownerless-store claim closed today; forced RLS on app data | Automated cross-tenant test suite (two merchants, every route); remove the dead legacy `tenant.controller`; sign invoice PDF links |
| Payments and money movement | 8 | Server-side pricing, fail-closed verify, HMAC webhook, tenant and amount match | Timing-safe webhook signature compare; alert on `order_verify_mismatch`; payout-account change notification and cool-off |
| SSRF and outbound requests | 7 | `safeFetch` on all user-URL fetches, redirect and size limits | Pin the resolved IP for the connection (DNS rebinding); egress allowlist on Render if offered; audit any new `fetch(` of user input in CI |
| AI and prompt injection | 6 | Data-not-instructions policy, per-workspace sandboxes, keys kept out of sandboxes | Full review of tool permissions (network egress from sandboxes, file reads outside the workspace); red-team prompts from storefront content; output filter for secrets |
| Input validation and uploads | 8 | DTO validation, upload limits, byte checks | Fuzz the public storefront and order endpoints |
| Secrets management | 5 | Secrets live in Render, Vercel and Cloudflare env, not in git | **Rotate the two exposed secrets**; inventory and rotation schedule; separate Paystack keys per environment |
| Dependencies and supply chain | 6 | Lockfiles, `npm ci`, script allowlist | `zod` 4 (frontend) and `tar` 8 (core tooling) majors; triage the 65 Dependabot alerts; pin GitHub Actions by SHA |
| Logging, monitoring and response | 6 | Structured request logs, runtime metrics, crash logs, Cloudflare events, CT | Log shipping with alerts (5xx rate, p95, verify mismatches); uptime checks; written incident runbook |
| Availability and resilience | 6 | Neon always on and autoscaling; timeouts and graceful shutdown; load-tested (see INFRA doc) | Two or more backend instances on a larger plan; health-check-driven restarts; DB failover plan |
| Data protection and backup | 7 | Neon PITR, separate app-data project, RLS | Restore drill; encrypted logical backups off Neon; retention policy |

**Overall: 70 / 100.** That is reasonable for launch with known, bounded gaps. None of the open items is an unauthenticated route to another merchant's data or money. The weakest areas are secrets (until rotation is done) and AI tooling scope.

## 5. Tightening backlog (start here tomorrow)

### P0: within 24 hours of launch
1. **Rotate the exposed secrets.**
   - Neon: reset the `neondb_owner` password, then update `DATABASE_URL` and `DIRECT_URL` on Render (backend and Core if it uses it).
   - Generate a new `ENGINE_KEY_ENCRYPTION_SECRET`. Existing encrypted engine keys must be re-encrypted, so check `engine.service.ts` for a dual-key read before switching, or plan a re-encrypt script.
2. **Alerts.** At minimum, an uptime check on `/api/v5/health/ready` and on a store home page (Better Stack, UptimeRobot or Cloudflare Health Checks), alerting to email and phone.
3. Watch `order_verify_mismatch` and the 5xx counts in `runtime_metrics` during launch day.

### P1: this week
4. Timing-safe Paystack webhook comparison: `timingSafeEqual` on equal-length buffers in the webhook handler, instead of `!==`.
5. Delete the legacy `tenant.controller` and anything only it imports. The module is not mounted, so this is dead code that could be re-enabled by mistake.
6. Signed, expiring invoice PDF links instead of public-by-UUID `/invoices/:id/pdf`.
7. `safeFetch` DNS pinning: resolve once, connect to that IP with the original Host and SNI (an undici `Agent` with a custom `lookup`), so a DNS answer can't change between check and connect.
8. Cross-tenant test suite: two seeded merchants, call every authenticated route with A's token on B's ids, and expect 403/404. Run it in CI.
9. Prompt-injection review: list every agent tool and its reach (network, filesystem, secrets). Test with hostile store content ("ignore previous instructions…", hidden HTML text, image text).
10. Log shipping and alerting (Better Stack, Axiom, Grafana Cloud or Datadog). The JSON lines need no code change.

### P2: next two weeks
11. **`zod` 4** in the frontend. Used client-side only (careers apply form, SignupFlow, run-activity model). This is a major upgrade with API changes (`.email()` / `.url()` moves, error-map changes), so it needs a careful pass and a build. The vulnerable parsing paths take only the user's own input in their own browser, so the live risk is low. Not patched before launch on purpose.
12. **`tar` 8** in Core. Copies 6.2.1 and 7.4.3 come in through build tooling only (electron rebuild, node-gyp, cacache, tailwind oxide) and are never used on untrusted archives at runtime. The fix needs major bumps of those tools. Not patched before launch on purpose.
13. Triage the remaining Dependabot alerts by runtime vs dev scope.
14. Payout-account change: email the owner and hold disbursements for 24 h after a change.
15. Merchant 2FA (TOTP), required before changing payout details.
16. External pentest once the P1 items are closed.

## 6. How to verify a fix
- Backend: `cd seltra-web/backend && npx tsc --noEmit && npx jest --runInBand`. On 2026-12-14: 55 suites, 483 tests passed.
- Store Worker: `cd seltra-web/edge/subdomain-router && npm test`. 31 tests pass.
- Core gateway: `cd seltra-web/core/server && npx tsc -p tsconfig.json --noEmit`.
- Production checks:
  - `curl -I https://<store>.seltra.co/` shows the security headers;
  - `curl -I https://www.seltra.co/.env` returns 403;
  - `curl -X TRACE https://www.seltra.co/` returns 405.
