# Cloudflare hosting runbooks

Operational runbooks for generated-app hosting (see [CLOUDFLARE-HOSTING.md](CLOUDFLARE-HOSTING.md) for the design).
Each runbook covers detection, impact, immediate mitigation, recovery, verification and escalation.

**Key facts for every incident**

- A live site is `routes/<slug>.json` in the `seltra-routes` R2 bucket. The previous live route is `routes/<slug>.prev.json`.
- A Cloudflare-hosted build is the immutable prefix `sites/<tenantAppId>/<deploymentId>/` (files under `files/`, plus `manifest.json`).
- The router Worker `seltra-subdomain-router` serves `*.seltra.co/*` and custom domains. Route lookups are cached in the Worker for 5 seconds, so a route change takes effect within about 5 seconds.
- The authoritative history is the `Deployment` table (backend database). Core logs `publish_live`, `publish_failed`, `publish_artifacts_pruned` and `site_build_sandbox_destroy_failed` events as JSON.
- Escalation for every runbook: the on-call engineer first, then the CTO. For a Cloudflare platform incident, open a support case from the dashboard (Workers Paid). For GitHub, check githubstatus.com.

**Instant operator rollback (any host, about 5 seconds)**

Copy the previous route back over the current one. You can do this in the R2 dashboard: download `routes/<slug>.prev.json`, then upload it as `routes/<slug>.json`. With the API:

```bash
# Read-only check of both records first
curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/r2/buckets/seltra-routes/objects/routes/<slug>.prev.json"
# Restore it as the live route
curl -s -X PUT -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "content-type: application/json" \
  --data-binary @prev.json \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/r2/buckets/seltra-routes/objects/routes/<slug>.json"
```

Then verify: `curl -sI https://<slug>.seltra.co/ | grep -i x-seltra-deployment` must show the previous deployment id.

An operator route restore does not update the database. Afterwards, ask the merchant to roll back from the dashboard (or do it for them), so that the `Deployment` rows match what is live.

---

## 1. Deploy failed before upload (build or install error)

- **Detection:** the deployment is `FAILED` with `BUILD_FAILED`, `BUILD_OUTPUT_INVALID` or `BUILD_OUTPUT_TOO_LARGE`. Core logs `publish_failed`. The dashboard shows the redacted build log tail (`buildLogTail`).
- **Impact:** none for visitors. The previous deployment keeps serving, because nothing was uploaded or routed.
- **Mitigation:** none needed.
- **Recovery:** read `buildLogTail`. For code errors, the merchant asks the agent to fix the build and publishes again. For `BUILD_OUTPUT_TOO_LARGE`, the limits are 3,000 files, 150 MB in total and 25 MB per file, so remove large media from `public/`.
- **Verify:** the next publish reaches `LIVE`.
- **Escalate:** if builds fail across many apps at once, suspect the sandbox image or the registry (see runbook 7).

## 2. Uploaded, but hostname verification failed

- **Detection:** `FAILED` with `HOSTNAME_VERIFY_FAILED`. The orchestrator has already restored the previous route.
- **Impact:** the address keeps serving the previous deployment. If the site was never published before, the address shows the legacy or "not found" page.
- **Mitigation:** confirm the router is healthy with `curl -sI https://<slug>.seltra.co/`. Look for `x-seltra-deployment` and 200.
- **Recovery:** check the router Worker's logs in the dashboard (Workers, then `seltra-subdomain-router`, then Logs). Check that the `ROUTES` binding is `seltra-routes`. Republish.
- **Verify:** the public hostname returns the new `x-seltra-deployment`, and `/<entry>` returns JavaScript.
- **Escalate:** if every hostname fails, treat it as a router outage. Redeploy the last known-good router with `npx wrangler deploy`, using the previous commit of `edge/subdomain-router`.

## 3. A new deployment causes errors

- **Detection:** merchant report, a rise in 5xx or 404 responses in router logs for one slug, or a broken checkout.
- **Impact:** one store.
- **Mitigation:** the merchant rolls back from the dashboard (Publish history, then Restore) with one click. No rebuild is needed: the previous artifact is still in R2. Operators can use the instant operator rollback above.
- **Recovery:** fix forward in the builder and publish again.
- **Verify:** `x-seltra-deployment` matches the intended deployment, and the key journeys (home, product, checkout) load.
- **Escalate:** if the fault is in shared code (the scaffold or the store API), escalate to engineering.

## 4. Roll back to a previous deployment

- **Merchant path:** dashboard, Publish history, then Restore on any `LIVE` or `SUPERSEDED` deployment that passed verification. Cloudflare artifacts restore instantly. Vercel-era deployments restore while `VERCEL_TOKEN` is still configured.
- **Operator path:** the instant operator rollback above.
- **Retention:** each app keeps its live artifact plus the five most recent verified artifacts. Older ones are pruned after each successful publish.
- **Verify:** `curl -sI https://<slug>.seltra.co/` shows the restored deployment id.

## 5. GitHub unavailable or rate-limited

- **Detection:** `SOURCE_NOT_SAVED`, `GITHUB_TOKEN_FAILED` or `WORKSPACE_RESTORE_FAILED` errors. githubstatus.com reports an incident.
- **Impact:** new publishes and migrations stop. Live sites are unaffected, because serving never touches GitHub.
- **Mitigation:** none needed for visitors. Tell merchants that publishing is delayed.
- **Recovery:** retry after GitHub recovers. Publishes are idempotent per key, and a retry starts a clean attempt.
- **Verify:** a test publish reaches `LIVE`.
- **Escalate:** if the GitHub App installation lost access to `Seltra-Cloud` repositories, an org owner must re-grant it.

## 6. Cloudflare API, R2 or Containers unavailable

- **Detection:** `SANDBOX_*`, `R2_*` or `ARTIFACT_UPLOAD_FAILED` errors. cloudflarestatus.com reports an incident.
- **Impact:** publishing stops. Serving continues while the Workers edge and R2 reads are up. Edge-cached files keep serving through a brief R2 read outage.
- **Mitigation:** none possible for the edge itself. During the migration window, keep `PUBLISH_PROVIDER=vercel` available as a fallback only for new publishes, and only if the outage is long.
- **Recovery:** retry publishes once the incident is resolved.
- **Verify:** a test publish reaches `LIVE`.
- **Escalate:** open a Cloudflare support case.

## 7. Container build timeout or resource exhaustion

- **Detection:** a build hangs and then fails with `BUILD_FAILED`, a long `buildMs` in timings, or `CONTAINER_NOT_STARTED` or `RUNTIME_TIMEOUT` from the gateway. The gateway logs `sandbox_runtime_start_failed`.
- **Impact:** the affected publish fails. Live sites are unaffected.
- **Mitigation:** check the container instance limits in the dashboard (Workers, Containers). Check the gateway's per-project create cap.
- **Recovery:** retry. If one app consistently exceeds the 6-minute build ceiling, inspect its dependencies. Disposable build sandboxes are destroyed on every exit path. If `site_build_sandbox_destroy_failed` appears, the idle reaper removes the sandbox after `SANDBOX_IDLE_REAP_MINUTES`.
- **Verify:** `GET /v1/workspaces` on the gateway does not keep growing.
- **Escalate:** engineering, to raise the instance type or limits.

## 8. Wrong hostname mapping

- **Detection:** a store shows another store's content, or `x-seltra-deployment` does not match the app's live deployment.
- **Impact:** high (wrong merchant content).
- **Mitigation:** delete or restore the wrong `routes/<slug>.json` right away. Deleting it makes the address fall back to the legacy page, which is safe.
- **Recovery:** compare `routes/<slug>.json` (`appId`, `tenantId`, `deploymentId`) with the backend's `TenantApp.liveDeploymentId`. Then republish the correct app.
- **Verify:** the hostname shows the correct deployment id and content.
- **Escalate:** treat it as a security incident if any private data was exposed.

## 9. Merchant application suspended or deleted

- **Action:** unpublish from the dashboard, or operator-delete `routes/<slug>.json` and any `hosts/<domain>.json`. The router stops serving within about 5 seconds.
- **Artifacts:** they are not public once no route points at them. To remove them, delete `sites/<tenantAppId>/` (for example with `rclone purge` or the dashboard).
- **Verify:** `curl -sI https://<slug>.seltra.co/` no longer shows `x-seltra-deployment`.

## 10. Startup credits exhausted or expired

- **Detection:** the Cloudflare billing page shows credits at zero or expired, and invoices start charging the card.
- **Impact:** none technical. The same code runs, and only the payer changes.
- **Action:** review the cost dashboard against [CLOUDFLARE-HOSTING.md](CLOUDFLARE-HOSTING.md) §8. Confirm that the card on file is valid and that budget alerts are set.
- **Escalate:** finance, if spend exceeds the budget.

## 11. Workers AI billing spike

- **Detection:** a Workers AI usage alert fires, or Workers AI spend jumps in billing. Workers AI has been billed separately since 1 Dec 2026 and is not covered by credits.
- **Mitigation:** lower `MODEL_MAX_TOKENS_PER_RUN` and `MODEL_MAX_TOKENS_PER_WORKSPACE` in Core's environment. Check for a runaway loop (one workspace with many runs).
- **Recovery:** find the cause (an abusive tenant, a retry storm, a model change) and fix it. Do not switch models without a quality and cost benchmark.
- **Escalate:** the CTO.

## 12. Restore a deployment from GitHub source and artifact metadata

- **Use when:** an artifact was lost (for example an accidental bucket delete), or a site must be rebuilt exactly.
- **Steps:**
  1. Find the deployment's `sourceCommitSha` and the app's `githubRepoFullName` in the backend.
  2. If the app is live, run `node scripts/web/migrate-hosting.mjs --core <core> --slugs <slug> --execute --force` from `seltra-web/core`. This rebuilds the exact live revision in a disposable sandbox and switches the hostname (`--force` is needed when the site is already on Cloudflare). Otherwise, the merchant publishes again.
  3. If the route bucket itself was lost, recreate `seltra-routes` with the same name. Then run step 2 for every live slug: list them from the backend (`TenantApp` rows with `publicationStatus = PUBLISHED`).
- **Verify:** each hostname serves `x-seltra-deployment`, and the manifest `sourceSha` equals the recorded commit.
