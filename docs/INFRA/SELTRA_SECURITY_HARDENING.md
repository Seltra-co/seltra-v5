# SELTRA_SECURITY_HARDENING.md

Internal security hardening plan for Seltra v5 (frontend, backend, Core). Run it stage by stage with Claude Code in the repo, **before** the external consultant starts on Monday 7 December 2026, then run Stage 10 after each of his reports.

Seltra Company Limited, v5 relaunch: 15 December 2026.

---

## 0. How to use this file

Paste this into the repo root as `SELTRA_SECURITY_HARDENING.md`, then tell Claude:

> Read SELTRA_SECURITY_HARDENING.md. Run Stage 0, then stop and show me the Stage 0 output. After I say "next", run the next stage. Never skip a stage. Never start a stage without finishing the previous one.

One stage per session turn. Each stage ends with a **Stage report** in `security/reports/stage-N.md`. Do not move on until the report exists and the **Exit check** passes.

### Ground rules (apply to every stage)

1. **Local or staging only.** Run every test against a local instance (Docker or `npm run dev`) or the staging deployment. Never run an attack, scan, fuzzer or load test against production, against `seltra.co` live, or against any third party (Cloudflare, Vercel, GitHub, Moolre, Paystack, model providers).
2. **Only our own code and our own accounts.** Test accounts and fake data only. Never read, copy or print real merchant or customer data.
3. **Never print secrets.** If you find a secret, report its file, line and type (for example "Paystack live key, `backend/.env.example` line 14"). Redact all but the last 4 characters. Treat every secret you find as leaked and list it for rotation.
4. **Work on a branch:** `security/hardening-stage-1-2026-12`. One commit per fix, message format `security(<area>): <what> [SEC-NNN]`. No force pushes. No changes to `main`.
5. **Prove before you fix, and prove after you fix.** For every finding write a reproduction (a script or curl against the local instance), then the fix, then a regression test that fails before the fix and passes after.
6. **Do not break the product.** Run the existing test suite before and after each fix. If a fix breaks a test, stop and report instead of editing the test to pass.
7. **Ask before destructive or wide changes:** dependency major upgrades, schema migrations, auth redesigns, anything touching payments. Describe the change and wait.
8. **No weaponising.** Write the minimum proof of concept needed to show a finding is real. Do not build general-purpose attack tools.
9. **Record uncertainty.** If you could not verify something, write "unverified" with the reason. Do not guess.

### Severity rubric

| Level | Meaning | Fix deadline |
| --- | --- | --- |
| Critical | Takes over accounts or tenants, steals data or money, or runs code on our infrastructure | Before 15 December relaunch |
| High | Cross-tenant data exposure, auth bypass with conditions, secrets exposed, payment tampering | Before 15 December relaunch |
| Medium | Needs unusual conditions or a logged-in attacker; weak defences | Within Stage 2 (January) |
| Low | Hardening, information leaks of low value | Backlog |
| Info | Observation, no direct risk | None |

### Finding format (use for every finding)

```
ID: SEC-001
Title:
Severity: Critical | High | Medium | Low | Info
Area: frontend | backend | core | infra | dependencies | secrets
Location: path:line (and route or endpoint)
What is wrong:
How to reproduce (local only):
Impact on merchants or customers:
Fix:
Regression test:
Status: open | fixed | accepted-risk | unverified
```

Collect all findings in `security/FINDINGS.md`.

---

## Stage 0: Setup and inventory

**Goal:** know exactly what exists before testing anything.

Tasks:
1. Create the branch and the folders `security/`, `security/reports/`, `security/scripts/`.
2. List every app and package in the repo: Next.js frontend, NestJS backend (Prisma, PostgreSQL), Core (`v5-core`, agent runtime, sandbox, websocket and RPC server), and any workers or scripts. Record the language, framework, entry point, port and how to run each one locally.
3. Run the existing build, lint and test commands. Record what passes and fails today (this is the baseline).
4. Produce `security/INVENTORY.md` with:
   - all HTTP routes and controllers (backend), all Next.js route handlers and server actions (frontend), all Core endpoints, websocket events and RPC methods;
   - for each one: path, method, auth required (yes/no/which guard), role needed, tenant-scoped (yes/no);
   - all environment variables the code reads (name, which service, secret or not), without values;
   - all third-party services called (Moolre, Paystack, Cloudflare Workers AI, GitHub, Vercel, email or SMS providers, others found in code);
   - all places the code writes files, runs shell commands, launches a browser, or makes outbound HTTP calls on behalf of a user.
5. Draw the trust boundaries in text: browser, frontend server, backend, Core, sandbox, GitHub, Vercel, Cloudflare, payment providers, database.

**Exit check:** `INVENTORY.md` exists, baseline test results recorded, every endpoint listed with its auth status. List any endpoint with auth status "unknown" at the top.

---

## Stage 1: Threat model

**Goal:** decide where an attacker would go first.

Using `INVENTORY.md`, write `security/THREAT_MODEL.md` with a STRIDE table (Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of privilege) for each component. Include at least these Seltra-specific attack scenarios, each with likelihood, impact and the code that would stop it:

1. Merchant A reads or edits Merchant B's store, products, orders, customers or payouts (multi-tenancy).
2. An attacker forges or replays a Moolre or Paystack webhook to mark an order as paid.
3. An attacker changes a price, quantity or amount in a checkout request.
4. An attacker abuses the AI builder: prompt injection in a user prompt, an uploaded file or a scraped web page makes the agent leak secrets, call tools it should not, write files outside the project, or run commands in the sandbox.
5. The sandbox reaches things it should not: internal services, cloud metadata, other tenants' sandboxes, our GitHub org tokens.
6. An attacker steals the GitHub or Vercel tokens used for publishing, or publishes into someone else's repo or domain.
7. Generated storefronts carry XSS or malicious scripts that hit the merchant's customers.
8. Subdomain takeover or hijack of merchant subdomains, deleted-store domains or `*.seltra.co` records.
9. Websocket or RPC hijack: connecting without auth, cross-origin websocket, reading another user's agent stream.
10. Account takeover: weak password reset, missing rate limiting, session fixation, token leakage.
11. Cost abuse: someone triggers unlimited model calls, builds or sandboxes on our account.
12. Dev and debug leftovers reaching production: dev admin login in Core, tunnels such as `core-dev`, verbose errors, test endpoints.

**Exit check:** each of the 12 scenarios has a verdict ("covered", "partly covered", "not covered", "unknown") with file references. Anything other than "covered" becomes a test target in Stages 3 to 7.

---

## Stage 2: Secrets, dependencies and supply chain

**Goal:** remove the easy wins.

Tasks:
1. **Secrets scan** of the working tree and the full git history. Use `gitleaks detect --source . --log-opts="--all"` and `trufflehog git file://. --only-verified` if installable; otherwise use ripgrep patterns for key names (`API_KEY`, `SECRET`, `TOKEN`, `PASSWORD`, `PRIVATE KEY`, `sk_live`, `pk_live`, `Bearer `). Check `.env*` files, Dockerfiles, CI config, docs, `*.md` handoff files, and test fixtures.
2. **Dependency audit:** `npm audit --omit=dev` for every package, plus `osv-scanner` if available. Separate production from dev-only findings. Do not auto-run `npm audit fix --force`. Propose upgrades and wait.
3. **Lockfiles and install scripts:** confirm lockfiles are committed, check for packages with install scripts, typosquat-looking names and abandoned packages in dependencies.
4. **Container and CI review:** scan Dockerfiles for root users, `latest` tags, secrets in build args and exposed ports (`trivy config .` if available). Review GitHub Actions for `pull_request_target`, unpinned third-party actions, and secrets exposed to forks.
5. **Repo hygiene:** check `.gitignore` covers `.env*`, keys, build output, local sandbox data. Check that `.env.example` has no real values.

Fix now (no approval needed): remove committed secrets from the tree, add missing `.gitignore` entries, pin obviously unpinned actions. List every leaked secret in `security/ROTATE_NOW.md` for William and Jerry to rotate manually. **Do not rotate or call any provider yourself.**

**Exit check:** `security/reports/stage-2.md` lists secrets found (redacted), vulnerable production dependencies with fix versions, and the rotation list.

---

## Stage 3: Static analysis

**Goal:** find bug classes across the whole codebase quickly.

Tasks:
1. Run `semgrep --config p/owasp-top-ten --config p/typescript --config p/nodejs --config p/jwt` (or the nearest equivalent rulesets) on frontend, backend and Core. If Semgrep cannot be installed, review manually using the checklist below.
2. Run ESLint with `eslint-plugin-security` on a temporary config (do not commit a config that breaks CI).
3. Run `tsc --noEmit` and note `any` casts and `@ts-ignore` in auth, payment and tenant code.
4. Manual grep checklist, then read each hit in context:
   - `$queryRaw`, `$executeRaw`, `queryRawUnsafe` (Prisma raw SQL)
   - `eval(`, `new Function(`, `child_process`, `exec(`, `spawn(`, `execSync(`
   - `dangerouslySetInnerHTML`, `innerHTML`, `document.write`
   - `fs.readFile`, `fs.writeFile`, `path.join` with user input (path traversal)
   - `fetch(`, `axios`, `got(`, `http.request` with user-controlled URLs (SSRF)
   - `JWT`, `jsonwebtoken`, `jwt.verify`, `algorithms`, `ignoreExpiration`, hardcoded secrets
   - `cors(`, `origin: '*'`, `credentials: true`
   - `Math.random()` used for tokens or IDs
   - `console.log` of tokens, passwords, request bodies, headers
5. Triage: discard false positives with a one-line reason; turn the rest into findings.

**Exit check:** `stage-3.md` shows tool results, the manual checklist with each hit marked real or false positive, and new findings added to `FINDINGS.md`.

---

## Stage 4: Authentication, authorization and multi-tenancy (Backend + Frontend)

**Goal:** make sure nobody can act as someone else or see another tenant's data. This is the highest-value stage.

Tasks:
1. **Guards on every route.** From `INVENTORY.md`, confirm every controller route has an auth guard unless it is deliberately public. List every public route and justify it.
2. **Tenant isolation by query.** For every Prisma query on tenant-owned models (stores, apps, products, orders, customers, payouts, domains, builds, sandboxes, agent runs), confirm the query filters by the tenant or owner derived from the **authenticated session**, never from a request body, query string or URL parameter alone. Mark each as safe or unsafe.
3. **Write automated cross-tenant tests.** Create two test tenants (A and B). For every read, update and delete endpoint, write a test where A's token requests B's resource ID and must get 403 or 404. Run them against the local backend. Any 200 is a Critical or High finding.
4. **Role checks.** Confirm admin-only routes verify the role on the server. Hunt for client-side-only checks in Next.js.
5. **Sessions and tokens.** Review how login, JWT or session cookies, refresh and logout work: algorithm pinned, secret strength and source, expiry, rotation, revocation on logout and password change, cookie flags (`HttpOnly`, `Secure`, `SameSite`).
6. **Password and account flows.** Hashing algorithm and cost (argon2 or bcrypt), password reset token entropy, expiry and single use, email enumeration through error messages, rate limiting and lockout on login, signup, reset and OTP endpoints.
7. **Mass assignment.** Confirm DTOs use `whitelist: true` and `forbidNonWhitelisted: true` in the NestJS `ValidationPipe`, and that role, tenant ID, price or status cannot be set through a create or update body.
8. **Core auth.** Confirm Core's own login and dev admin login are disabled or absent in any production or staging build, and that Core only accepts calls authenticated by the backend (signed token, shared secret over private network, or equivalent). Test an unauthenticated call to every Core route and websocket event locally.

**Exit check:** cross-tenant test suite committed in `backend/test/security/` and green after fixes; `stage-4.md` lists every public route with its justification and every unsafe query found.

---

## Stage 5: Input handling, injection and the AI agent

**Goal:** stop untrusted input from becoming code, queries or tool actions.

Tasks:
1. **Validation:** every DTO has type, length and format limits. Add request body size limits and file upload limits (size, type by content, not by extension, and storage path).
2. **SQL injection:** confirm all raw queries are parameterised. Test with local payloads on search, filter, sort and ID parameters.
3. **XSS:**
   - in the Next.js app: unescaped user content, `dangerouslySetInnerHTML`, markdown rendering, URL schemes in links (`javascript:`);
   - in **generated storefronts**: whether AI output, merchant text or product descriptions can inject script into the customer-facing page; confirm a Content Security Policy is applied to generated sites and merchant content is escaped or sanitised.
4. **SSRF:** every feature that fetches a URL on a user's behalf (image import, web search, scraping, agent browser, webhooks, domain checks) must block private, loopback and link-local addresses (including `169.254.169.254`), non-HTTP schemes, and redirects to those. Test locally with a harmless local listener.
5. **Path traversal and file writes:** in the builder and sandbox, confirm file writes are confined to the project directory (`../`, absolute paths, symlinks, URL-encoded variants) and that GitHub push only includes intended files.
6. **Agent and prompt injection** (Core): 
   - list every tool the agent can call (shell, file write, browser/Playwright, network, GitHub, Vercel, domain purchase, image generation) and what each can reach;
   - confirm tools run with least privilege: no production secrets in the sandbox environment, no GitHub org or Vercel tokens inside the sandbox, scoped short-lived credentials only;
   - test locally that text hidden in a prompt, an attached file, or a web page the agent reads cannot cause it to reveal environment variables or system prompts, call a tool outside the user's project, or publish elsewhere;
   - confirm the agent's tool calls are logged with user, tenant, project and arguments;
   - confirm per-user and per-tenant limits exist for builds, sandboxes, model calls and tokens, with a hard cap and a circuit breaker.
7. **Sandbox isolation:** one sandbox per project, no shared filesystem between tenants, outbound network restricted where possible, sandbox destroyed when a store is deleted (a previously observed bug: a deleted store's sandbox kept running; verify it is fixed).

**Exit check:** `stage-5.md` includes the list of agent tools with their reach, the SSRF and traversal test results, and fixes with regression tests.

---

## Stage 6: Payments, webhooks and business logic

**Goal:** make sure nobody can get goods for free or move money wrongly.

Tasks:
1. **Webhook authenticity:** Moolre and Paystack webhooks must verify the provider's signature on the **raw body** using constant-time comparison, reject missing or invalid signatures, and reject replays (timestamp window or event ID stored and checked).
2. **Idempotency:** the same webhook delivered twice must not credit, fulfil or pay out twice. Write a test.
3. **Amount integrity:** the server must compute totals from its own product data. Confirm a client cannot change price, quantity, currency, discount or shipping in the request. Confirm the paid amount and currency from the provider match the order before marking it paid.
4. **Order state machine:** an order can only move through valid states; a customer cannot mark their own order paid, refunded or delivered; the callback or redirect URL alone must never mark an order paid.
5. **Checkout determinism:** follow the checkout rules recorded in the project's architecture decisions (if `architecture-decisions.md` exists, read it first and keep to it). Checkout logic must not be decided by the AI agent at runtime.
6. **Race conditions:** double-submit and parallel requests on coupon use, stock decrement, payout and refund. Write a concurrency test against the local database.
7. **Merchant payout settings:** changing a payout account or phone number must require re-authentication and notify the merchant.
8. **Numbers:** money stored as integers (pesewas, cents) or decimals, never floats.

**Exit check:** webhook signature, replay, idempotency and amount-tampering tests committed and green; `stage-6.md` lists every payment-related finding.

---

## Stage 7: Infrastructure, headers and the web guard

**Goal:** put guard rails around the application. "Web guard" here means the layer of rules, headers and limits in front of the app.

Tasks:
1. **Security headers** on the frontend and backend: `Content-Security-Policy` (start in report-only mode and then enforce), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `frame-ancestors` or `X-Frame-Options`. Remove `X-Powered-By`.
2. **CORS:** an explicit allow-list of our origins, no wildcard with credentials. Same for websocket origin checks.
3. **Cookies:** `HttpOnly`, `Secure`, `SameSite=Lax` or `Strict` as appropriate. CSRF protection on cookie-authenticated state-changing routes.
4. **Rate limiting** (NestJS throttler or equivalent) on login, signup, password reset, OTP and SMS, checkout, webhooks (by signature, not just IP), AI and build endpoints, and any public form. Per-IP and per-account.
5. **Error handling:** production errors return a generic message and an ID; no stack traces, SQL, file paths or secrets in responses or in client-visible logs.
6. **Logging and audit:** log logins, failures, permission denials, role changes, payout changes, publishes and agent tool calls. Never log passwords, tokens or full card or phone data. Add a request ID.
7. **Cloudflare and Vercel config** (read the config in the repo; do not call live APIs): propose Cloudflare WAF managed rules, bot protection or Turnstile on signup and login, rate-limit rules, and "always HTTPS". Write the exact rules to `security/WEB_GUARD_RULES.md` for William or Jerry to apply by hand in the dashboards.
8. **DNS and subdomains:** list how `*.seltra.co` and tenant subdomains are created and removed. Confirm deleted stores and projects remove their DNS records and Vercel domains so a dangling record cannot be taken over.
9. **Environment separation:** dev, staging and production use different databases, keys and tokens. Dev tunnels (for example the named Cloudflare tunnel to a local Core) must never point production traffic at a developer machine or be reachable without auth.
10. **Database:** a least-privilege application database user, TLS to the database, backups and a tested restore (write the plan, do not run against production).

**Exit check:** headers and rate limits verified against the local running app with `curl -I` and a short script; `WEB_GUARD_RULES.md` written; `stage-7.md` lists what was changed in code and what needs manual dashboard action.

---

## Stage 8: Dynamic testing against the local instance

**Goal:** attack our own running app the way an outsider would, so the consultant's external test finds little.

Tasks:
1. Start the full stack locally with seed data and two test tenants. Never point any tool at production.
2. Run `OWASP ZAP` baseline and API scan (Docker image `zaproxy/zap-stable`) against the local frontend and backend. If Docker is unavailable, use `nikto` and `nuclei` with safe templates, local only.
3. Replay the Stage 4 to 7 test suites as one command: `npm run test:security` (create this script).
4. Manual external-style checks with `curl` against local: unauthenticated access to every route in `INVENTORY.md`, IDOR with swapped IDs, tampered JWTs (`alg: none`, wrong key, expired), CORS preflight from a foreign origin, websocket connection without a token, oversized bodies, malformed JSON.
5. Review what an outsider can learn without logging in: public routes, error messages, response headers, `robots.txt`, `sitemap.xml`, source maps in production builds, exposed `/api` docs or Swagger, `.git` or `.env` reachable, debug endpoints.

**Exit check:** `npm run test:security` is green; ZAP results triaged in `stage-8.md`; all Critical and High findings are fixed or have a written owner and date.

---

## Stage 9: Pre-handoff package for the consultant (do before Monday 7 December)

**Goal:** give the consultant everything he is allowed to have, and nothing he is not.

The consultant tests **from the outside only**. He gets **no source code**, no repo access, no server or cloud access and no admin credentials. Do not copy anything from this repo to him.

Tasks:
1. Write `security/CONSULTANT_BRIEF.md`, safe to email:
   - in-scope URLs and API base addresses (confirm with William and Jerry);
   - out-of-scope list (Cloudflare, Vercel, GitHub, Moolre, Paystack, personal devices);
   - what the product does, in plain language, and the main user journeys (merchant signup, builder, publish, storefront, checkout);
   - how test accounts work and the rate limits he should expect;
   - testing windows, emergency contacts, stop rule and reporting channel (copy from Schedule A of the offer letter);
   - a request that he reports critical and high findings within 24 hours.
2. List the **test accounts to create** on staging (one merchant, one second merchant for isolation tests, one customer; non-admin only). Do not create accounts on production yourself. Write the steps for William or Jerry.
3. Confirm the monitoring plan for his testing week: where logs will be read, who watches for outages, how to turn off his accounts immediately.
4. Do a final run of `npm run test:security` and record the date, commit hash and results in `security/reports/pre-consultant-baseline.md`.

**Exit check:** `CONSULTANT_BRIEF.md` contains no source code, no secrets, no internal hostnames and no internal architecture details beyond what an outside tester needs.

---

## Stage 10: After the consultant's report (patch and improve)

Run this after Stage 1 of his engagement ends (report due Friday 11 December), and again after Stage 2 (final report due by Friday 15 January 2027).

Tasks:
1. Put his report in `security/consultant/stage-1-report.md` (or the PDF path) and read it in full.
2. For each of his findings create a `FINDINGS.md` entry with his ID in the title. Map each to the code it affects. Mark any that you cannot reproduce as "unverified" with the reason, and send the question back to William.
3. Compare to our internal findings. List what he found that we missed (a gap in our process) and what we found that he could not see from outside (expected).
4. Fix in priority order: Critical, then High, then Medium. Same rules as before: reproduction, fix, regression test, one commit per fix.
5. Update the threat model and add a regression test for every confirmed finding so it can never come back.
6. After fixes ship, tell William exactly which finding IDs are ready for the consultant to retest, and the staging URL to retest on. Do not tell him "all fixed" without the test evidence.
7. Write `security/reports/post-consultant-summary.md`: findings by severity, fixed, open, accepted risk (with the owner's name and a review date), and the lessons for the next round.
8. After Stage 2's final report, draft the security policies the consultant delivered into `security/policies/` for review by William and Jerry.

**Exit check:** every consultant finding has a status, a commit, and a regression test or a written reason why not.

---

## Quick command checklist

```bash
# Stage 2
gitleaks detect --source . --log-opts="--all" --redact
trufflehog git file://. --only-verified
npm audit --omit=dev
trivy config .

# Stage 3
semgrep --config p/owasp-top-ten --config p/typescript --config p/nodejs --config p/jwt .
npx tsc --noEmit

# Stage 7 (header check, local)
curl -sI http://localhost:3000 | head -30
curl -sI http://localhost:4000/health | head -30

# Stage 8 (ZAP baseline, local only)
docker run --rm -t --network host zaproxy/zap-stable zap-baseline.py -t http://localhost:3000
```

Adjust ports and paths to the real repo. If a tool is not installed, say so in the stage report and use the manual checklist instead.

---

## Definition of done (before the 15 December relaunch)

- [ ] Stages 0 to 9 reports exist in `security/reports/`
- [ ] No open Critical or High findings
- [ ] Every leaked secret rotated by William or Jerry (`ROTATE_NOW.md` cleared)
- [ ] Cross-tenant, webhook, idempotency and amount-tampering tests green
- [ ] Core dev login and debug endpoints absent from production builds
- [ ] Rate limits, headers and CORS verified locally; WAF rules applied by hand in Cloudflare
- [ ] Consultant brief sent; test accounts created; monitoring and kill switch ready
- [ ] Stage 10 scheduled for after each consultant report
