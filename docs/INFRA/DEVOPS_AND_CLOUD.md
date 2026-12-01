# Seltra V5 — DevOps & Cloud Architecture
## Cloudflare-native deployment platform, GitHub-backed durability, zero merchant-facing disruption

**Document type:** Engineering architecture and migration directive  
**Audience:** Claude Pro acting as Senior Cloud Architect, AI Engineer, and DevOps Engineer; Seltra founding and engineering team  
**Target launch:** 10 December 2026  
**Status:** Implementation directive  
**Primary objective:** Replace Vercel as the generated-application hosting and deployment provider without changing the merchant build experience, the existing application-generation pipeline, or the one-click publishing workflow.

---

## 1. Executive mandate

Seltra V5 is already built. The task is **not** to redesign Seltra, rebuild its agents, change its application-generation workflow, or introduce a new merchant experience.

The task is to replace the Vercel deployment destination with a Cloudflare-native deployment platform and create a reusable deployment engine inside Seltra.

The finished system must preserve this merchant journey:

1. A merchant describes what they want.
2. Seltra's existing agents plan, generate, build, and verify the application.
3. The merchant clicks **Deploy** once.
4. Seltra deploys the application without exposing infrastructure details.
5. The merchant receives and can share a stable Seltra URL(shop.seltra.co).
6. Future edits can be redeployed without changing the URL or losing data.

The merchant must not know or care that Vercel has been replaced. The experience should feel the same or better: fast, reliable, predictable, and seamless.

### Non-negotiable outcomes

- No changes to the existing merchant-facing build, plan, chat, or deploy workflow unless required to preserve compatibility.
- No unnecessary changes to the agents, prompts, orchestration, generated application conventions, or build pipeline.
- No regeneration of existing merchant applications.
- No loss of existing GitHub repositories, source code, deployment history, merchant data, URLs, or integrations.
- No production cutover until representative applications pass build, runtime, security, performance, and rollback tests.
- A deployment should normally complete within the existing build budget, with a **target end-to-end build-and-deploy time under 5–7 minutes**. Measure build time and deployment time separately.
- The platform must operate after the $10,000 Cloudflare for Startups credits expire or become unavailable. (https://www.cloudflare.com/startups/)
- Infrastructure failures must be visible and recoverable. Never report success to the merchant before production routing has been verified.
- The migration must be reversible during rollout.

**Priority order:** merchant continuity → correctness and data safety → reliability/security → performance → cost optimization. Cost reduction must not compromise the first four.

---

## 2. Current state and confirmed context

### 2.1 Existing application lifecycle

The current development architecture is:

- Seltra V5 frontend and platform experience have historically been hosted on Vercel. We keep the v5 frontend only on vercel, don't touch it. Only merchant generated apps deployed and hosted in cloudflare.
- Core backend services have been hosted on Render (two web services).
- AI-generated applications are built in an isolated/ephemeral Cloudflare sandbox environment.
- Generated application source code is persisted in GitHub.
- Vercel receives the application for deployment.
- Cloudflare manages DNS and Seltra subdomain routing.

The earlier Render free-service disk limitation led to an ephemeral build strategy. The generated workspace must not be treated as durable storage.

### 2.2 GitHub organization boundaries

There are two separate GitHub organizations. Preserve this separation.

**`Seltra-co` — core product**
- Actual Seltra merchant application and platform repositories.
- Core product code and platform services.
- Internal platform source code.

**`Seltra-Cloud` — generated application source**
- Private repositories created for generated merchant applications.
- Each generated application has its own repository, or retains its existing repository identity.
- Repositories are private by default to protect source code and merchant implementation details.

The visible repository examples in the current organization include generated repositories with names similar to `seltra-<id>-app1`. Do not infer merchant identity from repository names. Use the platform's existing application/repository mapping.

### 2.3 Cloudflare account and startup benefits

The Cloudflare for Startups welcome email confirms:

- $10,000 in Cloudflare credits.
- 12-month validity.
- Credits assigned to the existing Cloudflare account identified in the email.
- Product-specific limits and exclusions apply.
- Domain purchases through Cloudflare Registrar are excluded.
- The email explicitly warns that Workers AI and R2 have product caps.
- The welcome email says three Enterprise domains are available; verify their actual status and intended use in the dashboard.

A subsequent Cloudflare email confirms that the account has access to or has enabled:
- Containers
- Dynamic Workers
- Durable Objects
- Email Sending
- Pipelines
- Workers Trace Events Logpush

Treat these emails as evidence of account entitlement/availability, **not** as proof of unlimited usage or blanket credit coverage. Verify actual billing eligibility, account limits, product caps, and activation requirements in the account before provisioning production resources.

### 2.4 Workers AI billing change

The Cloudflare for Startups notice states that, beginning **1 December 2026**, Workers AI usage is no longer covered by the startup credits and will be billed separately at standard Workers AI pricing to the payment method on file.

Implications:
- Do not assume the $10,000 credit covers inference.
- Do not assume inference is free because the account has startup benefits.
- Do not migrate models automatically.
- Measure cost per successful build and per agent task.
- Introduce or verify inference budgets, usage accounting, alerts, and provider/model routing independently of infrastructure-credit accounting.

Existing Seltra model configuration recorded during planning:
- Default build model: `@cf/deepseek-ai/deepseek-v4.1-flash-1017`
- Reasoning model: `@cf/zai-org/glm-5.3`

Verify the current live configuration in the repository before making any change. Do not assume these values are still deployed.

---

## 3. Target architecture

### 3.1 Provider responsibilities

| Provider / system | Responsibility |
|---|---|
| Cloudflare | Build sandbox/containers, generated-app runtime, application routing, edge delivery, DNS, storage and supporting platform services |
| GitHub `Seltra-co` | Seltra core product source (Do not touch) |
| GitHub `Seltra-Cloud` | Durable private source repositories for generated applications |
| Render | Retain the two existing core services initially, unless a separate, low-risk migration is justified |
| Vercel | Existing deployment provider during migration only; retire after verified cutover |

Do not migrate the two Render services as part of the Vercel replacement unless their migration is essential. Keep the scope controlled.

### 3.2 Cloudflare components and intended use
https://developers.cloudflare.com/agent-setup/claude-code/

**A. Cloudflare Containers — build and verification environment**

Use Containers for build workloads requiring a Linux environment, Node.js, npm/pnpm, child processes, filesystem access, native dependencies, Vite builds, tests, and other conventional build tooling.

The build environment is ephemeral:
- Create or allocate an isolated build environment for a build job.
- Fetch the selected source revision.
- Install dependencies using the repository's lockfile and existing package manager.
- Run the existing build and verification commands.
- Produce a deployable artifact.
- Persist source and build metadata durably.
- Upload/deploy the artifact.
- Clean up or allow the environment to sleep/destroy after completion.

Never rely on a container's local disk as durable storage. Store source in GitHub and durable build artifacts/manifests in an appropriate durable store.

Use resource profiles based on measured workload. Do not default every build to the largest instance. Benchmark representative builds before choosing instance size and concurrency.

**B. Workers for Platforms (WFP) — preferred production runtime for generated applications**

Evaluate and use Workers for Platforms as the primary multi-tenant generated-app hosting model, subject to a successful proof of concept and verification of the current account's entitlement, pricing, and limits.

Core concepts:
- Dispatch namespace(s) hold merchant/user Workers.
- Seltra's control plane deploys application Workers through the Cloudflare API.
- A dispatch Worker resolves a validated hostname/application mapping and invokes the correct user Worker.
- Use separate staging and production namespaces where practical.
- Apply per-application CPU, subrequest, and other resource limits.
- Keep user-generated applications isolated; do not execute arbitrary merchant code in the trusted control-plane Worker.

Do not assume that “unlimited Workers in a namespace” means unlimited free capacity. Confirm current script pricing, request/CPU allowances, runtime constraints, account quotas, and any product-specific terms.

**C. Workers Static Assets — serve React/Vite output efficiently**

For React + Vite applications, prefer Cloudflare Workers Static Assets integrated with the application's Worker where compatible.

Expected structure:
- Static frontend output (typically `dist/`) is uploaded as Worker static assets.
- API requests are handled by the associated Worker/backend runtime.
- Static asset delivery should use Cloudflare's asset-serving and caching behavior.
- Configure SPA fallback correctly.
- Ensure API routes are not swallowed by SPA fallback.
- Use immutable, content-hashed asset names where the existing build supports them.
- Plan for deployment-version asset consistency/version skew.

Do not assume every generated app is a static-only SPA. Inspect the actual generated output and API/backend conventions. The runtime must preserve full-stack functionality.

**D. Dynamic Workers — targeted isolated JavaScript execution**

Use Dynamic Workers where they add value for isolated JavaScript execution, agent-generated scripts, previews, or lightweight code execution.

Do not substitute Dynamic Workers for a Linux build environment. They are not a general replacement for Containers, nor should they be treated as conventional persistent Node.js servers.

**E. Cloudflare data services**

Use existing services where appropriate and only provision new ones when justified:

- **R2:** durable object/file storage, build artifacts, generated uploads, and application assets that should not live in ephemeral build environments.
- **D1:** suitable relational application data where the existing data model and isolation design support it.
- **KV:** hostname-to-application lookup and other suitable globally distributed, read-heavy metadata. Do not use KV as the sole source of truth for transactional deployment state.
- **Durable Objects:** coordination, per-application state, deployment locks, real-time state, or strongly coordinated workflows where appropriate.
- **Queues / Workflows:** asynchronous deployment jobs, retries, cleanup, and long-running orchestration if they improve reliability.
- **Pipelines:** optional analytics/event ingestion into R2; not required for launch unless already part of the product.
- **Email Sending:** optional for deployment notifications or product email; do not introduce it into the critical deployment path without need.
- **Logpush:** optional export of logs to an observability destination; ensure retention, access, and cost are configured.

Do not create one D1 database per merchant by default without first checking account quotas, operational complexity, isolation requirements, and the existing shared-database model. The current architecture selected in this discussion is a shared database with tenant separation. Preserve it unless repository inspection shows otherwise.

### 3.3 Logical architecture

```text
Merchant
   |
   v
Seltra V5 UI (existing)
   |
   v
Existing agent/build pipeline (preserve)
   |
   v
Reusable Deployment Engine (new internal platform capability)
   |
   +--> Build job / isolated Cloudflare Container
   |       |
   |       +--> Install + build + verify
   |       +--> Produce immutable artifact
   |
   +--> GitHub App --> Seltra-Cloud private repository
   |       |
   |       +--> Durable source revision / commit SHA
   |
   +--> Cloudflare deployment adapter
   |       |
   |       +--> Deploy Worker + static assets
   |       +--> Store deployment metadata
   |
   +--> Hostname registry
           |
           v
Cloudflare wildcard domain + dispatch Worker
           |
           v
Merchant application Worker
           |
           +--> Existing/shared application data services
           +--> R2 assets where applicable
```

Render continues to serve the two core services initially. The platform control plane must remain independent from the generated application runtime.

---

## 4. The reusable Seltra Deployment Engine

This is the principal engineering deliverable. Build it as a reusable internal service/module with provider adapters, not as logic embedded inside individual AI agents.

### 4.1 Design principles

- Agents request deployment; they do not manage Cloudflare credentials or infrastructure directly.
- The engine owns deployment state and lifecycle.
- The engine is idempotent: retrying a job must not create duplicate production applications or corrupt state.
- Every deployment is traceable to an application ID, source commit, build artifact, deployment ID, and environment.
- The engine supports create, update, rollback, status, and cleanup.
- Provider-specific logic is behind interfaces/adapters.
- Cloudflare is the initial production adapter. The architecture should permit a future provider adapter without changing merchant UX or the agent pipeline.
- All operations must be observable and auditable.

### 4.2 Suggested interface

Adapt names and types to Seltra's existing language, architecture, conventions, and repository layout. Do not introduce a new service or framework merely to match this example.

```ts
interface DeploymentEngine {
  deploy(input: DeployApplicationInput): Promise<DeploymentResult>;
  getStatus(deploymentId: string): Promise<DeploymentStatus>;
  rollback(input: RollbackInput): Promise<DeploymentResult>;
  listVersions(applicationId: string): Promise<DeploymentVersion[]>;
  deleteDeployment(input: DeleteDeploymentInput): Promise<void>;
}

interface DeployApplicationInput {
  applicationId: string;
  environment: "staging" | "production";
  repositoryId: string;
  commitSha: string;
  requestedHostname: string;
  buildConfig?: Record<string, unknown>;
  idempotencyKey: string;
}

interface DeploymentResult {
  deploymentId: string;
  applicationId: string;
  hostname: string;
  url: string;
  status: "queued" | "building" | "deploying" | "verifying" | "ready" | "failed";
  sourceCommit: string;
  provider: "cloudflare";
  providerDeploymentId?: string;
  createdAt: string;
}
```

This is a conceptual contract, not a requirement to copy code blindly. First inspect Seltra's existing APIs, types, persistence layer, job model, and conventions. Extend them rather than duplicating them.

### 4.3 Required engine operations

- `buildApplication()`
- `verifyApplication()`
- `persistSource()`
- `createBuildArtifact()`
- `deployApplication()`
- `registerHostname()`
- `verifyProductionRoute()`
- `getDeploymentStatus()`
- `rollbackDeployment()`
- `destroySandbox()`
- `cleanupExpiredArtifacts()`

The engine should expose a stable interface to the existing Seltra backend. The merchant's existing Deploy button and API contract should remain unchanged wherever possible.

### 4.4 Deployment state machine

Use explicit, persisted states. At minimum:

```text
REQUESTED
  -> SOURCE_RESOLVED
  -> BUILD_QUEUED
  -> BUILDING
  -> BUILD_VERIFIED
  -> SOURCE_PERSISTED
  -> ARTIFACT_STORED
  -> DEPLOYING
  -> ROUTE_REGISTERING
  -> PRODUCTION_VERIFYING
  -> READY

Any non-terminal state -> RETRYABLE_FAILURE or FAILED
READY -> ROLLBACK_IN_PROGRESS -> READY (previous version)
```

Requirements:
- Persist state transitions.
- Record timestamps and error codes.
- Distinguish retryable infrastructure errors from permanent build/configuration errors.
- Use bounded retries with exponential backoff and jitter.
- Avoid duplicate deploys through idempotency keys and deployment locks.
- Never mark a deployment `READY` before an external health check against the final hostname succeeds.
- Do not delete the previous healthy deployment until the new deployment is verified and the rollback retention policy permits cleanup.

### 4.5 Deployment metadata

Persist a record for every application and every deployment. Include at least:

**Application record**
- `applicationId`
- merchant/tenant identifier
- GitHub organization and repository identifier
- canonical repository URL or GitHub repository ID
- production hostname
- current active deployment ID
- current provider
- created/updated timestamps

**Deployment record**
- `deploymentId`
- `applicationId`
- environment
- source commit SHA
- artifact key and checksum
- provider and provider deployment/script ID
- hostname
- state
- build start/end and deploy start/end timestamps
- build logs reference
- health-check result
- error category and safe error message
- rollback target
- created by / triggering request
- idempotency key

Keep transactional deployment state in the existing authoritative platform database. KV can be a routing lookup/cache, not the only durable record.

---

## 5. Source durability and GitHub integration

### 5.1 GitHub remains the source of truth

The source code for every generated application remains in `Seltra-Cloud`.

For each deployment:
1. Resolve the correct repository and branch/revision from Seltra's application record.
2. Ensure the exact source revision is committed and pushed.
3. Record the immutable commit SHA.
4. Build from that exact revision or from a verified workspace snapshot associated with that revision.
5. Store artifact metadata and checksum.
6. Deploy the artifact.
7. Associate the deployment with the commit SHA.

Do not deploy from an untracked, temporary workspace without a durable source revision. If the product intentionally supports preview deployments before commit, make that explicit and preserve a durable snapshot/artifact reference.

### 5.2 GitHub App and permissions

Use a GitHub App installation for `Seltra-Cloud`, with the minimum required permissions. Prefer repository-scoped access and explicit repository selection. Avoid broad personal access tokens and unrestricted organization permissions. (We already did this but confirm)

Claude Pro has access to the GitHub configuration for `Seltra-Cloud` and may inspect and operate on the repositories required for this migration. This does **not** imply permission to expose secrets, weaken organization security, or modify unrelated repositories.

Never:
- Make generated repositories public.
- Commit Cloudflare API tokens, GitHub credentials, database credentials, or merchant secrets.
- Put server-side secrets into Vite `VITE_*` variables or other browser-exposed configuration.
- Log tokens or full secret values.
- Grant the build container broad access to the GitHub organization.

Use short-lived credentials where supported. Separate read-source and write-source permissions if practical.

### 5.3 Existing repository preservation

- Do not rename or delete existing generated repositories during migration.
- Do not rewrite Git history.
- Do not regenerate applications.
- Preserve branches, tags, commits, and existing repository settings unless a specific migration need is approved.
- Maintain the existing application-to-repository mapping.

---

## 6. Hostname, DNS, and routing design

### 6.1 Merchant URL continuity

The merchant's URL is a product contract. Preserve existing hostnames wherever possible.

Example:
- Existing: `merchant-a.seltra.co`
- After migration: `merchant-a.seltra.co`

The provider destination changes; the merchant-facing URL does not.

### 6.2 Wildcard domain and dispatch

Use a Cloudflare-managed wildcard hostname such as `*.seltra.co` if it matches the existing zone and routing design.

A dispatch Worker should:
1. Parse and normalize the request hostname.
2. Validate that it belongs to a Seltra-controlled domain.
3. Resolve the hostname to an active application/deployment record.
4. Reject unknown, disabled, suspended, or invalid hostnames safely.
5. Dispatch to the correct user Worker.
6. Apply appropriate security headers and request protections.
7. Emit structured routing telemetry.

Do not derive a Worker name directly from arbitrary user-controlled host input. Resolve it through a validated registry.

### 6.3 Registry consistency

The authoritative deployment/application database stores the hostname mapping and active deployment. KV may cache hostname lookups.

On publish:
- Deploy the new Worker version.
- Verify that the Worker is healthy.
- Update the authoritative active deployment.
- Update/invalidate routing cache safely.
- Verify the public hostname resolves to the new version.
- Mark deployment ready only after verification.

On rollback:
- Restore the previous active deployment mapping/version.
- Verify the hostname.
- Preserve the failed deployment record for diagnosis.

Use a short, explicit cache TTL or versioned cache invalidation strategy so stale routing does not create long outages after cutover.

### 6.4 Custom domains

The launch-critical requirement is the existing Seltra subdomain. Do not make custom-domain automation a blocker for December 10 unless it is already part of the current product promise. Design the registry so custom domains can be added later without replacing the deployment model.

---

## 7. Runtime compatibility and full-stack behavior

The selected application model recorded in this discussion is **React + Vite frontend with API/backend routes**, with a **shared database separated by merchant/tenant**. Verify this against the current repositories before implementation.

### 7.1 Frontend

- Serve built React assets through Cloudflare Static Assets where compatible.
- Preserve SPA routing and deep links.
- Preserve existing public paths, asset URLs, redirects, and headers.
- Ensure correct MIME types, compression, cache-control, and content-hashed asset caching.
- Do not cache authenticated or tenant-specific API responses as public static assets.
- Ensure old and new HTML/asset versions do not produce version-skew failures during rollout.

### 7.2 Backend

Inspect every generated-app backend convention and every Vercel-specific dependency.

Potential incompatibilities include:
- Vercel Functions and route conventions.
- Node.js APIs unavailable in the Workers runtime.
- Native Node modules and binary dependencies.
- Filesystem writes assumed to persist at runtime.
- Long-running processes and background workers.
- Unsupported sockets or runtime assumptions.
- Request/response APIs and streaming behavior.

Do not blindly rewrite generated applications. Establish a compatibility inventory and migration adapter/transform only where required. If a particular app genuinely requires a persistent Node server or unsupported runtime feature, document it and provide a deliberate compatibility path rather than silently deploying a broken app.

### 7.3 Shared database and tenant isolation

The selected current direction is a shared database with merchant/tenant separation. Preserve the existing database during the hosting migration.

- Do not migrate databases as part of the Vercel replacement.
- Preserve connection strings and secrets securely.
- Validate tenant authorization at every data-access boundary.
- Never trust tenant IDs supplied only by the browser.
- Run cross-tenant access tests.
- Preserve authentication, sessions, payment webhooks, uploads, and integrations.
- Confirm connection pooling and concurrency behavior for the chosen runtime.
- Keep migrations backward-compatible and out of the hosting cutover unless essential.

A Worker boundary is not a substitute for database authorization. Shared data services must enforce tenant isolation.

---

## 8. Performance and launch SLOs

The objective is not merely to make deployments work. The Cloudflare deployment path must feel at least as fast as the Vercel experience.

### 8.1 Build and deployment targets

Targets to measure and optimize:

| Metric | Target |
|---|---:|
| Build + deploy end-to-end | Under 5–7 minutes |
| Deployment API acknowledgement | Under 2 seconds under normal load |
| Routing after successful deploy | Verified before success is shown |
| Merchant URL continuity | No URL change |
| Failed deployment recovery | Automatic bounded retry or clear recoverable failure |
| Rollback | One controlled operation; no source regeneration |
| Static asset delivery | Edge-cached and content-hashed |
| Build concurrency | Configurable, queue-controlled, load-tested |

Do not claim an exact global latency target until measured from representative user regions, including Ghana/West Africa. Instrument real latency and compare against the current Vercel baseline.

### 8.2 Build-time budget

Measure these stages separately:
- Source resolution/checkout
- Dependency installation
- Build
- Tests and verification
- Source persistence
- Artifact upload
- Worker deployment
- Hostname registration
- Public health check

Optimize the actual bottleneck. Potential techniques:
- Lockfile-aware package manager selection.
- Dependency and package cache where safe.
- Reusable base container images.
- Avoid repeated installs when an immutable cache key matches.
- Parallelize independent validation tasks.
- Upload only required build output.
- Avoid rebuilding when the source commit and build configuration are unchanged.
- Use bounded concurrency to avoid resource contention.
- Keep deployment metadata small and avoid serial network calls where safe.

Cache keys must include lockfile hash, runtime/toolchain version, relevant build configuration, and any dependency-affecting inputs. Never share mutable dependency caches across untrusted tenants without a safe isolation design.

### 8.3 Static asset caching

Use long-lived immutable caching for content-hashed assets. Use revalidation or short caching for HTML and mutable manifests. Ensure API and personalized responses have appropriate cache policy. Verify SPA fallback and API routing independently.

---

## 9. Security and isolation requirements

Security is a launch blocker, not a post-launch enhancement.

### 9.1 Trust boundaries

Treat generated source code, dependencies, build scripts, and merchant-provided content as untrusted.

- Each build job must have an isolated execution environment.
- Do not run multiple unrelated tenants' untrusted build scripts in a shared writable sandbox.
- Do not expose platform credentials to generated code.
- Do not mount broad GitHub credentials into the build environment.
- Use short-lived, narrowly scoped credentials or a brokered source-fetch operation.
- Restrict outbound network access where feasible; allow only required package registries and approved services.
- Apply CPU, memory, execution-time, disk, and concurrency limits.
- Ensure build cleanup runs on success, failure, timeout, and cancellation.
- Treat container disk as ephemeral.
- Keep secrets out of source, artifacts, logs, and browser bundles.

Cloudflare's sandbox/container isolation guarantees must be checked against the actual product and execution model. Do not assume separate processes within one container are separate security tenants.

### 9.2 Worker isolation

Use Workers for Platforms user Workers in untrusted mode as intended by Cloudflare. Verify dispatch namespace configuration, bindings, outbound behavior, and namespace permissions. Apply custom per-user Worker limits to control abuse and denial-of-wallet risks.

The trusted dispatch Worker must not expose privileged bindings or secrets to user Workers unless explicitly required and reviewed.

### 9.3 API and account security

- Use separate tokens for production and staging.
- Scope tokens to the minimum account, zone, namespace, and operations required.
- Store tokens in Cloudflare secrets or the existing secure secret manager.
- Never place secrets in source control or frontend environment variables.
- Use separate namespace permissions for deployment automation.
- Rotate credentials and audit access.
- Validate webhook signatures.
- Apply rate limits and abuse controls to deployment APIs.
- Require authorization for deploy, rollback, delete, and custom-domain actions.
- Record security-relevant audit events without recording secret values.

### 9.4 Tenant isolation tests

At minimum, test:
- Merchant A cannot read Merchant B's data.
- Merchant A cannot access Merchant B's assets through guessed IDs.
- A generated app cannot access another app's secrets or internal bindings.
- A build job cannot access another build's filesystem or credentials.
- Unknown hostnames cannot dispatch to arbitrary Workers.
- Suspended/deleted apps cannot continue serving private or restricted content.
- Malformed host headers and path traversal attempts are rejected safely.

---

## 10. Reliability, failure handling, and durability

### 10.1 Durable source and artifact model

GitHub is the durable source-of-truth for application code. The build environment is disposable.

For every production deployment retain:
- Repository and commit SHA.
- Build configuration/toolchain identity.
- Artifact checksum and durable artifact location where needed.
- Provider deployment/script ID.
- Deployment manifest.
- Health-check result.
- Previous known-good deployment reference.

A GitHub source revision alone may not be sufficient for immediate rollback if dependencies or build tools change. Retain the deployable artifact or a reproducible build manifest for the rollback window.

### 10.2 Deployment atomicity

Never expose a half-deployed application.

Use a staged sequence:
1. Build new version.
2. Verify artifact.
3. Deploy new Worker/version.
4. Verify direct Worker endpoint or controlled staging route.
5. Switch hostname/active deployment mapping.
6. Verify public hostname.
7. Mark ready.
8. Retain prior deployment for rollback.

If any step fails before the route switch, keep serving the old version. If failure occurs after switching, automatically restore the previous mapping when the health check fails.

### 10.3 Retries and idempotency

- Use an idempotency key for every deploy request.
- A retry must resume or safely repeat the correct stage.
- Use exponential backoff with jitter for transient Cloudflare/GitHub/network errors.
- Do not retry deterministic source/build errors indefinitely.
- Apply retry ceilings and dead-letter handling for asynchronous jobs.
- Ensure cleanup is idempotent.
- Make cancellation safe and observable.

### 10.4 Backups and recovery

- GitHub repositories remain private and durable.
- Protect default branches and use appropriate repository retention/security settings.
- Retain deployment manifests and artifact references.
- Back up the authoritative application/deployment registry using the existing database's supported backup strategy.
- Document recovery of the dispatch Worker, hostname registry, and deployment metadata.
- Test restoring a known application and its hostname from source/artifact metadata.

---

## 11. Cost architecture: works with or without startup credits

The design must not depend on the startup grant to function.

### 11.1 Two operating modes

**Mode A — Startup credits available**

Use eligible Cloudflare products and entitlements to reduce Seltra's cash expenditure. Monitor actual credit deductions and excluded services. Do not over-provision merely because credits exist.

**Mode B — Startup credits expired, exhausted, or unavailable**

The same deployment architecture and code must continue working. Only the billing payer changes. Do not require a new architecture, a model migration, or a merchant workflow change when credits expire.

### 11.2 Cost controls

Build cost attribution by:
- Platform baseline
- Build minutes / container CPU and memory
- Number of deployed applications
- Requests and CPU per hosted application
- Static asset volume and storage
- D1/KV/Durable Objects usage
- Logs and observability
- Workers AI inference (separate billing category)
- Render core services
- External APIs and integrations

Required controls:
- Cloudflare spending limits where available and appropriate.
- Billing alerts before thresholds.
- Internal budget alerts at 50%, 75%, and 90% of monthly budget.
- Per-build resource/time ceilings.
- Per-application runtime limits.
- Abuse detection and rate limiting.
- Cost per successful build and cost per active merchant dashboard.
- Monthly reconciliation of actual Cloudflare invoices against Seltra's internal usage records.

Do not make the application unavailable to all merchants merely because a soft internal budget threshold is reached. Define graceful behavior: stop nonessential experiments, limit abusive workloads, queue nonurgent work, and alert operators. Protect serving of already-published merchant applications as a priority.

### 11.3 Pricing verification

Do not hard-code assumptions from an old pricing page. Before production, verify current Cloudflare pricing and the account's actual terms.

The Workers for Platforms documentation currently describes a paid subscription with included request, CPU, and script allowances and overage charges. Container compute/storage/egress is separately metered. Static asset requests have different billing behavior from requests invoking Worker code. Check the current official pricing pages and dashboard before finalizing the cost model.

Startup credits are not a substitute for cost engineering. The system must remain sustainable at standard rates.

### 11.4 Workers AI

Workers AI is separately billed from startup credits beginning 1 December 2026 according to the notice received by Seltra.

Keep inference accounting and infrastructure accounting separate:
- Track model/provider, input/output usage where available, task type, application/build ID, and estimated cost.
- Set inference budgets and alerts.
- Measure cost per successful generated application.
- Do not change models solely because of the billing notice.
- Benchmark alternatives using quality, latency, reliability, and cost before any model change.

---

## 12. Migration strategy: Vercel to Cloudflare

This is a controlled hosting migration, not a product rewrite.

### Phase 0 — Repository and account discovery

Before editing:
1. Inspect the relevant Seltra V5 repositories and deployment code.
2. Inspect the `Seltra-Cloud` organization and generated-app repository patterns.
3. Inspect the current Cloudflare account, zones, DNS records, Workers, Containers, Sandboxes, R2, D1, KV, Durable Objects, namespaces, tokens/permissions, billing and startup entitlements.
4. Inspect current Vercel projects, deployment settings, environment variables, build commands, domains and routing.
5. Inspect the two Render services and identify any deployment dependency.
6. Produce a concise current-state inventory and migration plan.
7. Identify existing deployment API contracts and merchant UI behavior.

Do not expose secrets in reports. Record secret names and locations, never values.

### Phase 1 — Architecture proof of concept

Choose one representative generated application with:
- React/Vite frontend.
- API/backend routes.
- Shared database access.
- Authentication if available.
- Image/file assets.
- At least one integration or webhook if representative.

Deploy it to a non-production Cloudflare staging namespace/hostname.

Verify:
- Build output and runtime compatibility.
- Static assets and SPA routes.
- API routes.
- Database operations and tenant context.
- Authentication/session behavior.
- Payment/webhook behavior if applicable.
- Uploads and asset delivery.
- Hostname routing.
- Logs and observability.
- Rollback.

Do not start bulk migration until the POC passes.

### Phase 2 — Implement reusable deployment engine

- Implement provider adapter and deployment lifecycle.
- Integrate with existing backend/control plane.
- Preserve existing Deploy API and UI.
- Add durable deployment records and state machine.
- Add idempotency, retries, rollback and health checks.
- Add structured logs, metrics and tracing.
- Add cost attribution.
- Add secrets and least-privilege permissions.

### Phase 3 — Existing application migration

Migrate existing Vercel applications in small batches.

For each app:
1. Resolve app/repository/hostname mapping.
2. Clone exact source revision.
3. Build in isolated Cloudflare build environment.
4. Verify runtime compatibility.
5. Deploy to Cloudflare without changing public hostname.
6. Run smoke tests against a staging/temporary route.
7. Cut over hostname mapping.
8. Verify public route and key user journeys.
9. Retain Vercel deployment for rollback.
10. Record migration status and evidence.

Do not delete repositories or Vercel deployments during the migration window.

### Phase 4 — New deployment path

Once the engine passes the acceptance gates, route new merchant deployments through Cloudflare by default.

Keep Vercel available as a temporary rollback target until confidence is established. Do not create new Vercel projects after the Cloudflare path is approved, except for an explicitly authorized rollback/test.

### Phase 5 — Retire Vercel

Only after:
- All active applications are migrated or explicitly dispositioned.
- No production traffic depends on Vercel.
- Existing hostnames are verified.
- Rollback and recovery have been tested.
- Billing and team-seat causes are understood.
- Build/deploy and runtime monitoring are stable.

Then disable Vercel auto-deployments and remove/cancel the Vercel subscription as appropriate. Verify no DNS, webhook, OAuth callback, cron, or integration still depends on Vercel.

---

## 13. December 10 launch plan

The V5 launch date is 10 December 2026. Merchants are ready. This migration must not jeopardize launch.

### Required sequence

**Immediately**
- Inventory and discovery.
- Confirm Cloudflare entitlements and account limits.
- Confirm current Vercel bill and prevent unnecessary new spend where safe.
- Establish staging resources and scoped tokens.
- Build one end-to-end POC.

**Before production cutover**
- Deployment engine implemented and tested.
- At least five representative applications deployed in staging.
- Existing merchant application migration tested.
- One-click deploy workflow tested end-to-end.
- Rollback tested.
- Hostname routing and TLS verified.
- Security/tenant isolation tests passed.
- Cost limits and alerts configured.
- Runbook and operator ownership documented.

**Launch gate**
Do not switch all production deployments until the acceptance criteria below pass. If the migration cannot be completed safely before launch, preserve the existing Vercel path temporarily rather than exposing merchants to a broken deployment experience. The target is Cloudflare-first by launch, but reliability and merchant continuity take precedence over a rushed cutover.

---

## 14. Acceptance criteria — definition of done

The migration is complete only when all relevant criteria pass.

### Merchant experience
- [ ] Existing merchant build flow is unchanged.
- [ ] Existing Deploy button/API contract is unchanged, or any unavoidable internal contract change is backward-compatible and invisible to merchants.
- [ ] Merchant can deploy with one click.
- [ ] Merchant receives a working Seltra URL.
- [ ] Merchant does not need to know Cloudflare, GitHub, Workers, Containers, or deployment settings.
- [ ] Existing merchant URLs remain unchanged.
- [ ] Updates do not create duplicate applications or change the URL.

### Build and deployment
- [ ] Existing generated React/Vite app builds successfully.
- [ ] Backend/API behavior works in the target runtime.
- [ ] Representative end-to-end build and deploy is under 5–7 minutes.
- [ ] Deployment status is persisted and observable.
- [ ] Idempotency and bounded retries work.
- [ ] Failed deployments do not replace a healthy version.
- [ ] Rollback restores the previous healthy deployment.
- [ ] Build environments are cleaned up on all exit paths.

### Data and source durability
- [ ] Existing `Seltra-Cloud` repositories remain private and intact.
- [ ] Exact commit SHA is associated with every deployment.
- [ ] Existing shared database is not unnecessarily migrated.
- [ ] Tenant isolation tests pass.
- [ ] Uploads/assets and payment/auth integrations work.
- [ ] Deployment metadata and artifacts are durably retained.

### Routing and runtime
- [ ] Wildcard hostname routing works.
- [ ] Unknown hostnames fail safely.
- [ ] TLS is valid.
- [ ] SPA deep links work.
- [ ] Static assets load and cache correctly.
- [ ] API paths route to backend code.
- [ ] No secrets or internal metadata leak to the browser.
- [ ] Production health checks pass before deployment is marked ready.

### Operations and cost
- [ ] Cloudflare spending/billing alerts are configured.
- [ ] Workers AI cost is separately monitored.
- [ ] Startup-credit expiry does not require code or architecture changes.
- [ ] Per-build and per-app usage can be attributed.
- [ ] Logs, errors, latency, and deployment status are observable.
- [ ] Vercel can be restored during the migration window.
- [ ] A documented incident and rollback runbook exists.

---

## 15. Required observability

Instrument the deployment engine and runtime with structured, correlated telemetry.

Every event should include, where applicable:
- `applicationId`
- `merchantId` or tenant ID (non-sensitive internal identifier)
- `deploymentId`
- `buildId`
- `commitSha`
- `environment`
- `provider`
- `stage`
- `durationMs`
- `status`
- `errorCode`

Never include secrets, access tokens, full payment details, or sensitive merchant payloads.

Track:
- Build queue wait time.
- Build duration.
- Dependency install duration.
- Verification duration.
- Artifact upload duration.
- Worker deployment duration.
- Hostname registration duration.
- Time to public readiness.
- Deployment success/failure rate.
- Rollback frequency.
- Runtime 4xx/5xx rate.
- Worker CPU and request usage.
- Container CPU/memory/disk usage.
- Per-app and per-merchant resource consumption.
- Cloudflare spend and credit drawdown.
- Workers AI inference spend separately.

Create alerts for:
- Deployment failure spikes.
- Public hostname health-check failures.
- Dispatch lookup failures.
- Elevated 5xx rates.
- Build queue backlog.
- Container resource exhaustion.
- Approaching Cloudflare spending thresholds.
- Unusual per-tenant request/CPU usage.
- GitHub API/rate-limit failures.

---

## 16. Operational runbooks required

Create concise runbooks in the repository for:

1. Deploy failed before Worker upload.
2. Worker deployed but hostname verification failed.
3. New deployment causes 5xx errors.
4. Roll back to previous deployment.
5. GitHub unavailable or rate-limited.
6. Cloudflare API unavailable or rate-limited.
7. Container build timeout or resource exhaustion.
8. Incorrect hostname mapping.
9. Merchant application suspended or deleted.
10. Startup credits exhausted or expired.
11. Workers AI billing spike.
12. Restore deployment from GitHub source and durable artifact metadata.

For each runbook include detection, impact, immediate mitigation, recovery, verification, and escalation.

---

## 17. Implementation rules for Claude

Claude is authorized to act as the senior cloud architect, AI engineer, and DevOps engineer for this migration, using its available GitHub access to `Seltra-Cloud` and the configured Cloudflare account.

### First inspect, then implement

- Inspect actual repositories, workflows, APIs, environment variables, Cloudflare resources, DNS, Vercel projects, and Render dependencies.
- Do not assume the architecture in this document perfectly describes every current implementation detail.
- Reconcile the document with the actual code and dashboard state.
- Produce a brief discovery report and concrete migration plan before destructive changes.
- Use the existing Seltra conventions and code structure.
- Do not create unnecessary services, duplicate deployment systems, or redesign working components.

### Safe execution

Claude may create or configure Cloudflare resources required by this architecture, including resources enabled by the startup benefits, provided it:
- Verifies the account and product eligibility first.
- Uses least-privilege credentials.
- Uses staging before production.
- Names and documents resources consistently.
- Records configuration and deployment IDs.
- Configures limits, alerts, and cleanup.
- Avoids unnecessary paid capacity.
- Does not expose secrets.

Do not:
- Delete existing GitHub repositories.
- Make repositories public.
- Delete Vercel projects or domains before cutover validation.
- Change merchant-facing flows.
- Regenerate existing merchant apps.
- Change database architecture as part of this migration without explicit technical necessity.
- Modify agent prompts/orchestration to compensate for deployment infrastructure.
- silently change generated app runtime assumptions.
- Claim completion without tests and evidence.

### Required deliverables

1. Current-state infrastructure inventory.
2. Final Cloudflare architecture and resource map.
3. Reusable deployment engine implementation.
4. Cloudflare staging and production deployment configuration.
5. GitHub integration and permission model.
6. Existing application migration tooling/runbook.
7. Rollback and disaster recovery procedure.
8. Cost model with credits and standard billing.
9. Observability and alert configuration.
10. Test report showing build/deploy timings and acceptance criteria.
11. Launch readiness report with any known limitations.

When complete, report:
- What changed.
- What did not change.
- Which applications were migrated.
- Which tests passed/failed.
- Measured build and deployment timings.
- Current Cloudflare resource usage and estimated standard-rate cost.
- Any outstanding risks.
- Exact rollback procedure.

---

## 18. Official technical references

Use current official Cloudflare documentation and verify it at implementation time. Product capabilities, limits, and prices can change.

- [Workers for Platforms — overview](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/)
- [How Workers for Platforms works](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/how-workers-for-platforms-works/)
- [Workers for Platforms pricing](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/reference/pricing/)
- [Workers for Platforms permissions](https://developers.cloudflare.com/workers/authorization/workers-for-platforms/)
- [Cloudflare Containers](https://developers.cloudflare.com/containers/)
- [Containers pricing](https://developers.cloudflare.com/containers/platform/pricing/)
- [Containers limits](https://developers.cloudflare.com/containers/platform/limits/)
- [Dynamic Workers](https://developers.cloudflare.com/dynamic-workers/)
- [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)
- [Static Assets billing and limitations](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
- [Workers limits and spending limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare Sandbox security](https://developers.cloudflare.com/sandbox/concepts/security/)
- [Cloudflare for Startups](https://www.cloudflare.com/startups/)
- [Workers AI](https://developers.cloudflare.com/workers-ai/)

---

## Final directive

**Build the infrastructure Seltra needs, not a new product.**

Seltra's agents already build applications. Merchants are already ready. The one-click deployment experience is already part of the product direction.

Replace the hosting destination, introduce a robust reusable deployment engine, and make Cloudflare an invisible infrastructure upgrade.

The result must be:
- Faster or at least as fast as the current experience.
- Globally performant.
- Securely isolated.
- Durable and recoverable.
- Observable and cost-controlled.
- Scalable from the first merchants to a large multi-tenant application platform.
- Independent of whether Cloudflare startup credits are available.

**The merchant should experience no migration. They should only experience Seltra working.**
