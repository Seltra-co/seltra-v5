# DB platform migration: Neon → PlanetScale (Postgres)

Status: plan, written 2026-12-14. We are not waiting for the Neon billing month to end. The migration starts once launch traffic is stable, and the cutover is planned for a low-traffic window.

Why: PlanetScale credits through the Cloudflare startup programme (Tier 2, up to $10k), always-on primaries with replicas and failover built in, and a cleaner path to separate clusters for platform and merchant data. Neon stays for v4 users and for test databases.

## 1. What we have today

| Database | Platform | Contents | Access |
|---|---|---|---|
| **Platform DB** | Neon `seltra-v5` (production branch), 0.5–4 CU, always on | 64 Prisma models, 65 migrations: users, auth, tenants and apps, products and orders, payments, ledger and disbursements, invoices, runs and run events, credits, billing, domains, engine keys and usage | Backend (Prisma, pooled, 15 connections per instance); a few `$queryRaw` calls (117 raw query sites in `backend/src`) |
| **Generated-app data** (merchants' own apps) | Separate Neon project, schema `seltra_apps` | JSONB collections per app, app users and sessions, files metadata | Backend `project-services` with `pg`, role `seltra_app_runtime` (`NOBYPASSRLS`), forced RLS on `seltra.app_id`, transaction-local `set_config` |
| **Core control plane** | Postgres via Core's own Prisma schema (5 models) | Gateway runs, workspaces, durability | Core gateway |
| v4 | Neon (v4 project) | Legacy users and stores | v4 services |
| Test and dev | Neon dev account | Test stores and data | Local and dev |

## 2. Target design

Separate what Seltra owns from what merchants' apps own. They have different load shapes, different blast radius and different growth.

```
PlanetScale org
├── seltra-platform        (Postgres, primary + 2 replicas, PS-20 or larger at start)
│     db: seltra            → backend Prisma (writes on primary, analytics reads on replica)
│     db: seltra_core       → Core control plane (own role, no access to seltra)
└── seltra-apps            (Postgres, separate cluster, PS-10 or larger)
      db: seltra_apps       → generated-app data, forced RLS per app_id (as today)
      (later) heavy apps    → their own database on this cluster or a dedicated one
```

Decisions:
1. **Two clusters, not one.** A merchant app with runaway traffic or a bad query can't slow checkout, auth or payouts, and the two can be sized, backed up and restored separately. Today's Neon split already works this way; keep it.
2. **Separate roles per service.** Backend, Core and app-runtime each get their own role with grants only on their own database. No service uses the owner role at runtime; migrations run with a separate migration role from CI.
3. **Keep the RLS model for app data.** One shared schema with `FORCE ROW LEVEL SECURITY` and a `NOBYPASSRLS` runtime role. **Check before migrating:** PlanetScale Postgres must allow `CREATE ROLE`, `ALTER TABLE … FORCE ROW LEVEL SECURITY` and `set_config` inside transactions through its pooler. If role creation is restricted, create `seltra_app_runtime` once by hand and turn off auto-creation in `project-data.db.ts`.
4. **Pooling.**
   - Render backend: connect through PlanetScale's PgBouncer endpoint in transaction mode. Prisma then needs `pgbouncer=true` (prepared statements off), which earlier cost about 5× latency per query on Neon (see `connection-url.ts`). **Measure both the direct and pooled endpoints before choosing.** With 2–4 instances × 15 connections, a direct connection is within limits and keeps prepared statements.
   - Cloudflare Workers that need the DB later: use Hyperdrive in front of PlanetScale.
5. **Region.** Put the primary in the same region as Render (Frankfurt or the current Render region) to keep the API-to-DB round trip under 5 ms. Most of our latency is user ↔ Render, not Render ↔ DB.
6. **Read replicas** for dashboards, insights and site-visit queries. Add a second Prisma client with a read-replica URL and use it only for read-only analytics endpoints.

## 3. Migration plan

### Phase 0: prepare (1–2 days)
- Create both PlanetScale clusters, databases and roles. Store the URLs as new env names (`DATABASE_URL_NEXT`, `PROJECT_DATA_DATABASE_URL_NEXT`) so nothing switches by accident.
- Compatibility check against PlanetScale Postgres:
  - extensions used by our migrations (`pgcrypto` / `gen_random_uuid`, others);
  - RLS and role creation (see 2.3);
  - advisory locks (app-data migrations use them);
  - `prisma migrate deploy` from an empty database;
  - the full backend test suite against a PlanetScale branch.
- Update `backend/src/db/connection-url.ts` to detect PlanetScale hosts (pooler vs direct) the way it detects Neon today, with the same timeouts.

### Phase 1: replicate (hours; runs in the background)
- Use Postgres logical replication from Neon (publisher) to PlanetScale (subscriber). Neon supports logical replication once `wal_level=logical` is set in the project settings. PlanetScale also offers a managed import that does the same.
- Apply the schema first (`prisma migrate deploy`), then create a subscription for all tables. Do the same for the app-data project.
- Watch replication lag until it is near zero. Compare row counts table by table.

### Phase 2: cutover (15–30 minute window)
1. Announce a short maintenance window. Put the backend in read-only mode: block writes with a maintenance flag, or stop Render briefly if the window is tiny. Stores keep serving from R2.
2. Wait for replication lag to reach 0, then stop the subscription.
3. Reset sequences on PlanetScale (logical replication does not copy sequence values). Most ids are UUIDs, but check every `autoincrement()` field.
4. Swap `DATABASE_URL`, `DIRECT_URL` and `PROJECT_DATA_DATABASE_URL` on Render (backend and Core). Render redeploys.
5. Smoke test: login, store edit, checkout with Paystack test mode, a builder run, an app-data write. Check `/api/v5/health/ready`.
6. Lift read-only mode.

### Phase 3: after cutover
- Keep Neon running read-only for 7 days as the rollback target. **Rollback** means swapping the env vars back. Any writes made on PlanetScale since cutover must be copied back, so keep the window short and decide quickly.
- Set up PlanetScale backups and do a restore drill.
- Then shrink Neon `seltra-v5` to the minimum and delete it after 30 days.

### Not moving
- **v4 users** stay on Neon v4 until v4 is retired; migrate them as a separate project with its own plan.
- **Test databases** stay on the Neon dev account.

## 4. Difficulty

| Part | Difficulty | Why |
|---|---|---|
| Platform schema (Prisma) | Low | Standard Postgres; `migrate deploy` recreates it |
| Data copy | Medium | Logical replication is reliable but needs sequence resets and row-count checks |
| App-data RLS and roles | **Medium–high** | Depends on PlanetScale allowing role creation and `FORCE RLS` through the pooler. Verify first; it decides the whole design |
| Prisma and pooler behaviour | Medium | Prepared statements vs PgBouncer latency; measure before choosing |
| Cutover | Low–medium | Short window; stores stay up; quick rollback by env swap |
| v4 | Separate project | Not in scope |

Estimate: 2–3 days of engineering spread over a week, plus a 30-minute cutover.

## 5. Checklist
- [ ] PlanetScale clusters and roles created; URLs stored under `_NEXT` names
- [ ] Compatibility check passed (extensions, RLS, roles, advisory locks, test suite)
- [ ] `connection-url.ts` knows PlanetScale; pooled vs direct latency measured
- [ ] Logical replication running; lag ≈ 0; row counts match
- [ ] Cutover done; smoke tests pass; Neon kept read-only for 7 days
- [ ] Backups and restore drill on PlanetScale
- [ ] Neon `seltra-v5` deleted after 30 days
