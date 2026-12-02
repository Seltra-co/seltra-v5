# SELTRA V5 — LOCAL-FIRST CLOUDFLARE TEST & VALIDATION DIRECTIVE

**Role:** Senior Cloud Architect, AI Engineer and DevOps Engineer  
**Project:** Seltra V5  
**Objective:** Complete the Vercel-to-Cloudflare migration locally, validate the entire merchant publishing experience through the browser, and prepare a production-ready migration without touching production.

## 1. Executive instruction

Approved to proceed with the Cloudflare migration implementation.

However, I want to correct an important aspect of the execution strategy:

**We are NOT pushing to GitHub, deploying to Render, or deploying to a remote staging environment at this stage.**

Everything must first be implemented and validated locally.

I want to test the actual Seltra V5 application through my browser, using the browser access already provided to you.

I should be able to:
1. Open my locally running Seltra V5 application.
2. Use the actual AI builder.
3. Generate different applications.
4. Build them through our existing agent pipeline.
5. Click the existing Publish/Deploy button.
6. Watch the publishing process.
7. Receive a working application URL.
8. Open that URL in my browser.
9. Test the generated application as a real user.
10. Repeat this process with several different application types.

This is how we establish confidence before production migration.

Do not stop at unit tests, mocked deployments or architecture diagrams. I want actual end-to-end validation.

## 2. Architecture decision

We are proceeding with the Cloudflare-native architecture.

Do not purchase Workers for Platforms at this stage.

The current architecture is based on:

- Cloudflare Containers for isolated application builds.
- GitHub `Seltra-Cloud` for durable application source.
- Cloudflare R2 for immutable application deployment snapshots.
- The existing Cloudflare subdomain router for serving applications.
- Seltra Core for deployment orchestration and application management.
- Render for the existing Core services, retained for now.
- Cloudflare Workers and Static Assets for routing and serving compiled React applications where appropriate.

Every generated application currently follows a React + Vite model and communicates with the Seltra API for server-side functionality.

The important architectural principle is:

**The generated application is compiled into static production assets. The application is served from Cloudflare, while Seltra's existing backend remains responsible for the platform's server-side functionality.**

Do not introduce a separate Worker for every generated application unless a demonstrated technical requirement justifies it.

### Application diversity

Seltra is a general-purpose AI application builder.

We generate more than online stores.

The architecture must support:

- E-commerce applications.
- Business dashboards.
- Management systems.
- Booking and scheduling applications.
- Interactive tools.
- Browser-based games.
- Canvas and WebGL applications.
- Other custom React + Vite applications.

Do not optimize the hosting architecture exclusively for e-commerce.

Validate that the architecture supports the full range of applications Seltra can generate.

## Phase Zero - Migrate existing stores to cloudflare
Migrate the 10 live stores in batches with migrate-hosting.mjs, dry run first.

## 3. Phase One — Local implementation

Start by inspecting the existing codebase and the unpushed branch:

`infra/cloudflare-hosting`

The existing implementation is committed locally as:

`692eb62`

Do not discard, overwrite or unnecessarily redesign the existing implementation.

Your responsibility is to complete and improve it.
Deploy/Run database migration on the db url in backend/.env

### Required work

1. Inspect the existing deployment engine.
2. Inspect the Cloudflare hosting adapter.
3. Inspect the router implementation.
4. Inspect the R2 snapshot implementation.
5. Inspect the existing publishing API and merchant-facing interface.
6. Inspect the build container configuration.
7. Inspect the existing application-to-GitHub repository mapping.
8. Inspect deployment history, idempotency, locking, quotas and rollback.
9. Inspect the existing Core environment configuration.
10. Identify all remaining Vercel dependencies.

Make the necessary code changes locally.

Preserve the existing Seltra architecture and working components.

Do not modify the agent orchestration, prompts, build workflow or merchant experience unnecessarily.

### Local configuration

Configure the local Core environment to use:

`PUBLISH_PROVIDER=cloudflare`

Use local environment files and appropriately scoped development credentials.

Do not modify Render environment variables.

Do not modify production environment variables.

Do not expose secrets in frontend configuration or commit them to Git.

## 4. Phase Two — Local Cloudflare environment

Use Cloudflare's local development capabilities wherever possible.

The objective is to validate the complete hosting architecture without requiring a production or remote staging deployment.

Use the appropriate local tooling for:

- Workers development.
- Router execution.
- R2-compatible local storage.
- Container builds.
- Static asset serving.
- Environment bindings.
- Routing and hostname resolution.

Use isolated test data and development resources.

Do not use production merchant data for destructive tests.

Do not create unnecessary remote Cloudflare resources simply to demonstrate progress.

If a specific Cloudflare capability cannot be faithfully simulated locally, identify the limitation and propose the smallest isolated remote test necessary. Obtain approval before making that remote change.

## 5. Phase Three — Test the real merchant experience

This is the most important phase.

Use the actual locally running Seltra V5 application and browser access.

Do not rely exclusively on manually uploading static test files.

Generate applications through Seltra itself.

### Test applications

At minimum, test these different categories:

**Test A — E-commerce application**
- Product listings.
- Product details.
- Cart and navigation.
- Images and assets.
- API communication.

**Test B — Business dashboard**
- Dashboard navigation.
- Charts and data visualizations.
- Interactive components.
- API requests.
- Authentication where applicable.

**Test C — Browser-based game**
- Canvas or WebGL rendering.
- Interactive gameplay.
- JavaScript execution.
- Asset loading.
- Performance during interaction.

**Test D — Management or booking application**
- Multiple routes.
- Forms.
- Data interactions.
- Deep linking.
- Browser refresh behavior.

These must be generated using Seltra's existing AI builder.

### For every application

1. Generate the application.
2. Allow the existing agents to complete their workflow.
3. Run the normal build process.
4. Click the existing Publish button.
5. Observe the complete deployment lifecycle.
6. Verify the snapshot is uploaded correctly.
7. Verify the router resolves the application hostname.
8. Open the generated URL in the browser.
9. Test the actual application.
10. Record build time, publish time and any errors.

The merchant should not experience a different workflow.

## 6. Phase Four — Deployment and runtime validation

Test the following comprehensively.

### Application compatibility
- React + Vite production builds.
- SPA routing.
- Deep links.
- Browser refreshes.
- Canvas.
- WebGL.
- Large JavaScript bundles.
- Images, fonts, videos and other assets.
- Dynamic imports and lazy loading.
- Browser storage.
- API integrations.
- Runtime configuration.

### Deployment lifecycle
- First deployment.
- Subsequent deployment.
- Updating an existing application.
- Deployment history.
- Version switching.
- Rollback.
- Failed build recovery.
- Duplicate deployment requests.
- Concurrent deployment attempts.
- Cleanup of old snapshots.

### Routing and delivery
- Wildcard subdomains.
- Correct application resolution.
- HTTPS.
- Cache headers.
- Compression.
- SPA fallback.
- 404 responses.
- Unknown hostnames.
- Asset caching.
- Browser cache invalidation.

### Security
- No publicly accessible private GitHub repositories.
- No published source maps.
- No secrets inside generated frontend bundles.
- No cross-merchant data access.
- No unrestricted build-container credentials.
- Secure signed upload URLs.
- Short-lived credentials.
- Correct R2 access controls.

### Reliability
- Failed uploads.
- Interrupted builds.
- Cloudflare API errors.
- Invalid snapshots.
- Router failures.
- Rollback after an unsuccessful deployment.
- Recovery of a previously deployed application.

A failed deployment must never replace a healthy application.

## 7. Phase Five — Performance benchmarking

Our target is an excellent publishing experience.

The existing architecture has an overall build-time target of under 5–7 minutes.

Normal publishing should be considerably faster.

Do not assume the estimated 11-second publishing time is correct until it has been measured.

Record these separately:

| Operation | Measurement |
|---|---|
| AI generation | Actual duration |
| Dependency installation | Actual duration |
| Production build | Actual duration |
| Build verification | Actual duration |
| Snapshot upload | Actual duration |
| Deployment registration | Actual duration |
| Public URL readiness | Actual duration |
| Total build and publishing | Actual duration |

Test both first-time and subsequent publishing.

Benchmark different application sizes and categories.

Identify performance bottlenecks rather than hiding them behind aggregate timings.

The objective is to maintain or improve the experience merchants currently receive.

## 8. Phase Six — Migration tooling for existing applications

We must preserve existing generated applications.

Do not regenerate existing merchant stores.

Complete the migration tooling locally.

The migration tool must:

- Discover existing application repositories.
- Resolve each application's exact live GitHub commit.
- Rebuild from the correct source revision.
- Create immutable R2 snapshots.
- Preserve application identifiers.
- Preserve merchant hostname mappings.
- Record deployment metadata.
- Validate the resulting application.
- Support dry-run execution.
- Support batch migration.
- Preserve the Vercel deployment as a rollback option.

Prepare and test the migration script against local test fixtures or safely isolated test applications.

Do not migrate the 10 existing production stores yet.

Do not modify their production DNS or deployment destinations.

The purpose of this phase is to make the migration process ready, predictable and repeatable.

## 9. Phase Seven — Reusable deployment engine

The existing deployment engine must remain the central publishing interface.

It must support:

- New application deployment.
- Application updates.
- Deployment history.
- Version management.
- Rollback.
- Snapshot verification.
- Hostname resolution.
- Deployment status.
- Failed deployment recovery.
- Cleanup.

Preserve existing:
- Idempotency.
- Deployment locks.
- Quotas.
- Application mappings.
- Merchant-facing publishing API.
- Existing publish interface.

Cloudflare should be an implementation detail behind the deployment engine.

Do not introduce Cloudflare-specific infrastructure requirements into the AI agents.

The agents should continue requesting application publication through the existing Seltra publishing interface.

## 10. Phase Eight — Cost and startup-credit independence

Our $10,000 Cloudflare startup credits should reduce our infrastructure expenditure, but they must not become an architectural dependency.

The same system must work:

- While credits are available.
- After credits are exhausted.
- After the 12-month startup benefit expires.
- Under standard Cloudflare billing.

Workers AI is separately billed from startup credits beginning December 1, 2026, according to the notification received.

Keep Workers AI inference costs separate from hosting costs.

Configure and document:
- Cloudflare spending alerts.
- Build resource limits.
- R2 storage and operations.
- Container usage.
- Worker requests and CPU usage.
- Per-application resource consumption.
- Cost per successful deployment.
- Cost per active merchant application.

Prepare billing alerts at 50%, 75% and 90% where supported.

Do not activate unnecessary paid services.

Do not purchase Workers for Platforms without a demonstrated requirement and a separate cost-benefit assessment.

## 11. Strict execution boundaries

This is critical.

During the current implementation and testing phase, you are authorized to:

- Modify local repositories.
- Modify local configuration.
- Improve the deployment engine.
- Improve Cloudflare integration code.
- Configure local development resources.
- Run local builds.
- Run automated tests.
- Run local containers.
- Use isolated test data.
- Run the local Seltra application.
- Use the browser to test the application.
- Generate and publish test applications locally.
- Create migration tooling.
- Document the production migration.

You are NOT authorized to:

- Push the branch to GitHub.
- Push changes to either Seltra organization.
- Deploy the backend to Render.
- Modify Render environment variables.
- Deploy the production router.
- Modify production Cloudflare DNS or routing.
- Change production Core environment variables.
- Migrate existing live merchant stores.
- Delete Vercel projects or deployments.
- Cancel Vercel.
- Expose private repositories.
- Change production databases.
- Perform destructive operations on existing merchant applications.

Do not confuse permission to modify the local migration code with permission to execute production migrations.

All production operations remain pending my approval.

## 12. Final browser testing and acceptance

I want to personally evaluate the actual experience.

Before declaring the local migration ready, ensure:

- [ ] Seltra V5 starts locally.
- [ ] Local Core uses the Cloudflare publishing adapter.
- [ ] The existing merchant publishing interface works.
- [ ] At least four different application categories are generated.
- [ ] Each application builds successfully.
- [ ] Each application publishes successfully.
- [ ] Each application receives a working URL.
- [ ] Applications load in the browser.
- [ ] Deep links and refreshes work.
- [ ] API integrations work.
- [ ] Assets load correctly.
- [ ] Updates work.
- [ ] Rollback works.
- [ ] Deployment history works.
- [ ] Failed deployment recovery works.
- [ ] Security checks pass.
- [ ] Performance benchmarks are recorded.
- [ ] Existing merchant applications remain untouched.
- [ ] No GitHub, Render or production changes have occurred.

### Browser access

Use the browser access already provided to you.

Make sure the local Seltra application is running and accessible to me.

Do not just tell me that testing is complete. Give me the actual local application URL and the test application URLs so I can interact with them.

I want to generate additional projects myself and repeat the publishing process.

## 13. Final report

When local validation is complete, provide:

1. What was implemented.
2. What existing code was preserved.
3. What was changed.
4. Which automated tests passed.
5. Which real applications were generated and published.
6. Actual build and publishing timings.
7. Browser test results.
8. Performance results.
9. Security and reliability findings.
10. Remaining limitations.
11. Estimated production Cloudflare costs without startup credits.
12. Production migration readiness.
13. A step-by-step production cutover plan.

Keep the branch local and unpushed.

Do not proceed to production until I have tested the experience and explicitly approved the next phase.

---

## FINAL DIRECTION

We have already built Seltra V5. We are not changing the product, the agents or the merchant experience.

We are changing the infrastructure responsible for hosting the applications Seltra generates.

I want the new infrastructure to be invisible to merchants.

They should continue to build ambitious applications, click one button and receive a working application URL.

Whether it is an online store, a business dashboard, a management system or a browser-based game, Seltra should be able to build and publish it reliably.

**Build locally. Test locally. Validate through my browser. Prove the architecture. Then wait for my production approval.**

Do not stop at a successful unit test. Prove the complete merchant experience.