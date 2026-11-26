# Seltra Project Services (generated-app data, auth, catalog)

Internal platform capability for apps Seltra generates. Not a public BaaS. Lives in `seltra-web/backend/src/project-services`.

## 1. What exists

| Piece | Where | Notes |
| --- | --- | --- |
| Capability manifest | `project-services/capabilities.ts` | Planner declares `capabilities` in the blueprint; backend normalizes and cross-checks with a deterministic classifier. Stored on `TenantApp.capabilities`. |
| Data service | `data.service.ts`, `app-services.controller.ts` | Declared collections only, four access modes, validation, quotas, cursor paging, optimistic versions. No SQL exposed. |
| App auth service | `app-auth.service.ts` | Register/login/logout/me, scrypt, opaque session tokens (hashed at rest), DB-backed lockout, audit trail. Project-scoped identities. |
| Provisioning | `provisioning.service.ts`, `project-services.service.ts` | Idempotent. Only runs when the manifest needs a database/auth/storage. Mirrors status on `TenantApp.servicesStatus`. |
| Deploy gate | `PublishService.begin`, core `publish/orchestrator.ts` | Publish fails early with `PROJECT_SERVICES_NOT_READY`; only public `VITE_SELTRA_*` vars reach Vercel. |
| Guardian agent | `guardian.ts`, `guardian.service.ts` | Every 10 min: DB health, storage, provisioning, credential stuffing, quotas, config. Supervisor remediates first; Seltra team emailed for critical, or high-and-unmitigated. |
| Canonical products | `store/product-schema.ts`, `store/products.service.ts` | Single source of truth read live by `GET /storefront/:slug/products`. |
| Agent guidance | `core/src/prompts/guides/seltra-services.md`, `local_agent_prompt.ts` | Seltra services only; `add_integration` disabled unless `SELTRA_ALLOW_EXTERNAL_DB_INTEGRATIONS=true`. |

## 2. Neon isolation decision

One Neon project dedicated to generated-app data, **separate from Seltra's own database**, one shared schema `seltra_apps`.

* Every tenant row carries `app_id`; every query filters on it.
* Row-Level Security is `ENABLE`d and `FORCE`d on every tenant table. Tenant queries run as `seltra_app_runtime` (`NOBYPASSRLS`, no access to the registry). This is required because Neon owners belong to `neon_superuser` and would otherwise bypass RLS. Role switch and `seltra.app_id` are transaction-local, so they are safe with the Neon pooler.
* `app_id` comes from the verified publishable key, never from client input.
* Why not a Neon project per app: the free plan is 100 projects/1 GB each and per-app projects add provisioning latency, cost and operational surface at 1,000 users. Heavy apps migrate to a dedicated project later (backup/restore below is the migration path).
* Why not schema-per-app: dynamic DDL per app multiplies migration risk; a constrained JSONB collection model with RLS gives equal isolation here.

Verified by `backend/src/__tests__/project-services.live.test.ts` against a real database.

## 3. Environments and the two Neon accounts

| Env | Account | Variables |
| --- | --- | --- |
| Dev | Dev Neon account (the one in `backend/.env` `DATABASE_URL`) | `PROJECT_DATA_DATABASE_URL` optional: falls back to `DATABASE_URL` using the isolated `seltra_apps` schema (non-production only). |
| Production | **Different** Neon account | `PROJECT_DATA_DATABASE_URL` **required**. Create a new Neon project (e.g. `seltra-apps`) in the prod account and use its **pooled** connection string. Without it production reports `PROJECT_DATA_NOT_CONFIGURED`, apps needing services refuse to publish, and the guardian raises `DATA_DB_NOT_DEDICATED` (critical). |

The service creates schema, role, tables and policies itself on first use (versioned migrations, advisory-locked). The connecting role needs `CREATEROLE` (default Neon owner role has it).

### Production environment checklist
```
PROJECT_DATA_DATABASE_URL=<pooled url of the prod app-data project>
PROJECT_SERVICES_PUBLIC_URL=https://<public api host>          # falls back to PUBLIC_API_URL
PROJECT_SERVICES_EXTRA_ORIGINS=                                 # optional extra allowed app origins
SECURITY_ESCALATION_EMAIL=<seltra team address>                 # guardian escalations (falls back to SIGNUP_NOTIFY_EMAIL)
RESEND_API_KEY=...                                              # required for escalation email
CORE_SERVICE_SECRET=<>=24 chars, matches Core>  JWT_SECRET=<>=32 chars>
PROJECT_DATA_STORAGE_LIMIT_BYTES=1073741824                     # set to the plan limit (Free = 1 GB)
# optional tuning: PROJECT_DATA_POOL_SIZE, PROJECT_MAX_RECORDS, PROJECT_MAX_USERS, PROJECT_MAX_RPM,
#                  APP_SESSION_TTL_DAYS, PROJECT_DELETE_RETENTION_DAYS, PROJECT_GUARDIAN_ENABLED
```
The Prisma migration `20261126000000_canonical_products_and_capabilities` (additive; backfills product slugs) is applied automatically when the Backend starts in production (`npm prestart` -> `scripts/migrate-on-start.mjs`, a no-op when nothing is pending; `MIGRATE_ON_START=false` disables it, in which case run `prisma migrate deploy` before releasing). A failed migration stops the start so the previous release keeps serving.

### Neon Free limits that matter (from the dev account console)
100 compute hours/project, 1 GB storage, 10 branches, 5 GB transfer. Compute suspends after 5 min idle (first request after idle is slower). The guardian watches storage; **upgrade or move heavy projects before 80%**. A dev-account example from the console: 96 MB used, 4 CU-hrs.

## 4. Security boundaries

* Browser holds only: service URL, project id, **publishable** key. No secret exists in any bundle or repo.
* Origin allowlist per project (published host, deployment host, preview host); keys can be rotated (`rotatePublishableKey`).
* Passwords: scrypt (N=16384), unique salt; sessions: 256-bit random tokens, SHA-256 at rest, 7-day expiry, revocable. Session tokens are held in `sessionStorage` by the client template (cleared when the tab closes) and are scoped to one project and one user: they cannot reach other projects or any Seltra API.
* Login lockout: 5 failed per email / 25 per IP per 15 min (DB-backed, cross-instance); per-IP and per-project request limits are per-instance.
* Audit events store hashed email/IP only.
* Seltra merchant auth is untouched and unrelated.

## 5. Runbook

* **Retry failed provisioning**: dashboard `POST /seltra/store/:id/project-services/:appId/provision` (idempotent) or let the guardian retry.
* **Backup one project**: `ProvisioningService.backupProject(appId)` (JSON; includes password hashes: store encrypted, never expose). **Restore**: `restoreProject(appId, backup)` (idempotent upsert; sessions not restored). Whole-database recovery: use Neon branch/point-in-time restore on the app-data project (Free plan history window is short: take a logical backup before risky changes).
* **Delete a project**: `scheduleDeletion(appId)` stops the API immediately; data is purged after `PROJECT_DELETE_RETENTION_DAYS` (30) by the nightly job, or `purgeNow` for an immediate erase.
* **Suspend an abusive project**: `setStatus(appId, 'SUSPENDED')`.
* **Move a heavy app to its own Neon project**: backup, point its registry row to a dedicated deployment (future work), restore.

## 6. Product sync model

Runtime catalog API: the deployed storefront reads active products live (`Cache-Control: max-age=15`). Merchant edits are visible within about 15 seconds without a rebuild; "published" means `status = active`. Agent sync is idempotent by slug and never overwrites merchant-edited fields (`manualFields`) or merchant-created products; blocked changes are reported as `protectedChanges`. Stock decrements once per paid order.

## 7. Auth flows, files and preview

* **Email verification, password reset, magic link** (Resend, Seltra-owned sender): single-use hashed tokens (24h / 1h / 15min), links only ever point at an origin the project allows, reset revokes all sessions, forgot/magic never reveal whether an address exists, per-address and per-IP hourly throttles, per-project daily email cap (`PROJECT_MAX_EMAILS_PER_DAY`, default 200) counted in `usage_daily.emails` for per-merchant spend tracking.
* **Google OAuth** (code flow + PKCE, stateless HMAC `state`, one-time exchange code back to the app). Needs `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `OAUTH_STATE_SECRET` (or `JWT_SECRET`) and the redirect URI `<PROJECT_SERVICES_PUBLIC_URL>/api/v5/app-services/v1/auth/oauth/google/callback` registered in Google Cloud. Verified with a mocked Google in tests; **not verified against real Google until you supply credentials.** Only verified provider emails are accepted; an existing account with the same verified email is linked.
* **File uploads to Cloudflare R2**: bytes stream through the backend (magic-byte type check, 10MB cap, PNG/JPEG/GIF/WebP/PDF/TXT/CSV, extension derived from the verified type), stored under `app-files/<appId>/<category>/`, downloads via 5-minute signed URLs, private by default (owner), categories named `public_*` are readable by anyone, quotas per project, objects erased on project purge. Env: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_APP_FILES_BUCKET` (dedicated bucket in production; dev falls back to `R2_BUCKET_NAME` with prefixed keys).
* **Preview**: the sandbox preview gets `VITE_SELTRA_SERVICES_URL` from the runtime environment, and the SDK fetches the project's public key from `GET /app-services/v1/bootstrap`. It only answers for a registered preview origin (unique per app), so previews run real auth, data and uploads while building, with a clear "setting up" state until provisioning finishes.

## 8. Known limitations (honest list)

* Not Better Auth: per-project identities need isolated user tables, which one Better Auth instance cannot provide without per-project instances (not meaningfully cheaper at 1,000 builders and harder to isolate). The service sits behind a narrow API so an adapter can replace the internals if that changes.
* Rate limits other than auth lockouts and email throttles are in-memory per instance.
* The product-approval UI for `protectedChanges` is not built (reported in the sync result).
* Google OAuth is untested against real Google until credentials exist.
