import type { VercelDeployment, VercelPublisher } from "./vercel.js";
import { artifactKeyFor, publicBuildEnv, type SiteArtifact, type SiteManifest } from "./site_build.js";

/**
 * Publish for core (Step 3E). The source of truth is the sha-verified save to the private GitHub repository
 * (Durability). This file turns that sha into a live site and records each step with the Backend, which owns the
 * deployment rows, quotas, idempotency and history.
 *
 * Two hosts sit behind one lifecycle:
 * - Cloudflare (PUBLISH_PROVIDER=cloudflare): the app is built in its own isolated sandbox, the immutable output is
 *   stored in R2 under `sites/<tenantAppId>/<deploymentId>/`, and the subdomain router Worker serves it.
 * - Vercel (legacy, kept for the migration window and for rollback to Vercel-era deployments).
 *
 * Every publish is staged: build, verify the artifact, bind the hostname, prove the public hostname serves exactly
 * this deployment, then report LIVE. Any failure before that leaves the previous deployment serving; a failure after
 * the hostname moved puts the previous route back.
 *
 * Dev mode (Vercel only, `direct`): the shareable address is the Vercel deployment URL itself. No route record is
 * written under the Seltra root domain, so a dev publish can never touch a real store address.
 */

export type PublishBackend = {
  call<T = Record<string, unknown>>(route: string, payload: Record<string, unknown>): Promise<T>;
};

export type SiteBuildRequest = {
  coreAppId: number;
  deploymentId: string;
  artifactKey: string;
  sourceSha: string;
  env: Record<string, string>;
  onStage: (stage: string, message: string) => Promise<void>;
};

export type PublishSource = {
  /** Save the workspace to GitHub now and return the confirmed revision per app. */
  saveNow(): Promise<Array<{ appId: number; sha: string }>>;
  /** Cloudflare hosting: build the saved revision inside this workspace's own sandbox and upload it. */
  buildSite?(request: SiteBuildRequest): Promise<SiteArtifact>;
};

export type PublishClaims = { sub: string; coreWorkspaceKey: string; storeSlug: string };

type RollbackTarget = {
  id: string;
  vercelOrigin?: string | null;
  vercelDeploymentId?: string | null;
  sourceCommitSha?: string | null;
  provider?: string | null;
  artifactKey?: string | null;
};
type Begun = { deploymentId: string; reused: boolean; status?: string; finishedAt?: string | null; slug: string; lastEventSeq?: number; rollbackTarget?: RollbackTarget };
type RepoInfo = { tenantAppId: string; tenantId?: string; githubRepoId?: string | null; githubRepoFullName?: string | null; githubRepoVisibility?: string | null; githubDefaultBranch?: string | null; lastPushedSha?: string | null; vercelProjectId?: string | null };
type ServicesConfig = { required?: boolean; ready?: boolean; env?: Record<string, string>; errorCode?: string; message?: string };
type MigrationBegun = Begun & {
  context: { tenantAppId: string; tenantId: string; coreAppId: number; ownerId: string; workspaceKey: string; githubRepoFullName: string; githubDefaultBranch?: string | null; sourceSha: string; liveProvider?: string };
};

const STATUS_RANK: Record<string, number> = { QUEUED: 0, PREPARING_WORKSPACE: 1, SAVING_SOURCE: 2, BUILDING: 3, VERIFYING: 4, ACTIVATING: 5, LIVE: 6, FAILED: 6 };

/** Where the public hostname is bound to a deployment: `routes/<slug>.json` in the routes bucket, read by the subdomain router Worker. */
export type RouteStore = {
  put(key: string, data: Buffer, contentType?: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
};

export type VercelRouteRecord = { provider?: "vercel"; slug: string; tenantId: string; appId: string; origin: string; deploymentId: string; vercelDeploymentId: string; sha: string; updatedAt: string };
/** `site` is the immutable R2 prefix the router serves; `entry` is the main module, checked through the public hostname. */
export type CloudflareRouteRecord = { v: 2; provider: "cloudflare"; slug: string; tenantId: string; appId: string; deploymentId: string; site: string; entry: string; sha: string; updatedAt: string };
export type RouteRecord = VercelRouteRecord | CloudflareRouteRecord;
type NewRoute = Omit<VercelRouteRecord, "updatedAt"> | Omit<CloudflareRouteRecord, "updatedAt">;

/** Cloudflare hosting services that do not depend on a merchant's live workspace. */
export type CloudflareHosting = {
  readManifest(artifactKey: string): Promise<SiteManifest | undefined>;
  /** Builds an exact revision from GitHub in a fresh, disposable build sandbox (migration and rebuilds). */
  buildFromRevision(input: { deploymentId: string; artifactKey: string; repoFullName: string; branch: string; sha: string; env: Record<string, string>; onStage: (stage: string, message: string) => Promise<void> }): Promise<SiteArtifact>;
  /** Deletes this app's artifacts that are not kept (best effort). */
  prune(tenantAppId: string, keep: string[]): Promise<{ deleted: number }>;
};

export type PublishOptions = {
  /** Present = publish to `<slug>.<rootDomain>`; absent = dev mode, the Vercel URL is the address (Vercel only). */
  routes?: { store: RouteStore; rootDomain: string };
  /** Legacy host. Needed for Vercel publishes and for rolling back to a Vercel-era deployment. */
  vercel?: VercelPublisher;
  /** New publishes go to Cloudflare when this is present. */
  cloudflare?: CloudflareHosting;
  backend: PublishBackend;
  publicApiUrl: string;
  deployTimeoutMs?: number;
  hostVerifyTimeoutMs?: number;
  fetcher?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (record: Record<string, unknown>) => void;
};

export class PublishFailure extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
const fail = (code: string, message: string) => new PublishFailure(code, message);
const codeOf = (error: unknown) => (error as { code?: unknown })?.code && typeof (error as { code: unknown }).code === "string" ? (error as { code: string }).code : "INTERNAL";

export type MigrationState = { slug: string; deploymentId?: string; state: "running" | "live" | "failed" | "skipped"; code?: string; message?: string; durationMs?: number };

export class PublishOrchestrator {
  private readonly running = new Set<string>();
  private readonly fetcher: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly migrations = new Map<string, MigrationState>();

  constructor(private readonly options: PublishOptions) {
    if (!options.vercel && !options.cloudflare) throw new Error("Publishing needs a hosting provider.");
    if (options.cloudflare && !options.routes) throw new Error("Cloudflare hosting serves through store hostnames and needs the routes bucket.");
    this.fetcher = options.fetcher ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Which host new publishes go to. */
  get provider(): "cloudflare" | "vercel" { return this.options.cloudflare ? "cloudflare" : "vercel"; }

  private log(record: Record<string, unknown>) { (this.options.log ?? ((r) => console.info(JSON.stringify(r))))(record); }

  private requireVercel(): VercelPublisher {
    if (!this.options.vercel) throw fail("PROVIDER_UNAVAILABLE", "This deployment was hosted on Vercel, which is no longer configured.");
    return this.options.vercel;
  }

  /** Registers the deployment with the Backend (idempotent per key) and runs it in the background. */
  async start(claims: PublishClaims, coreAppId: number, idempotencyKey: string, source: PublishSource, confirmReplaceLegacy = false): Promise<{ deploymentId: string; reused: boolean }> {
    const { backend } = this.options;
    await backend.call("active-run", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey });
    const begun = await backend.call<Begun>("begin", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId, idempotencyKey, confirmReplaceLegacy });
    if (begun.reused && begun.finishedAt) return { deploymentId: begun.deploymentId, reused: true };
    // A retry of the same key while the first attempt is still running must not start a second one.
    if (!this.running.has(begun.deploymentId)) {
      const job = this.options.cloudflare ? () => this.publishCloudflare(claims, coreAppId, begun, source) : () => this.publish(claims, coreAppId, begun, source);
      this.run(begun.deploymentId, job, begun.lastEventSeq ?? 1);
    }
    return { deploymentId: begun.deploymentId, reused: begun.reused };
  }

  async rollback(claims: PublishClaims, coreAppId: number, sourceId: string, idempotencyKey: string): Promise<{ deploymentId: string; reused: boolean }> {
    const { backend } = this.options;
    await backend.call("active-run", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey });
    const begun = await backend.call<Begun>("begin", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId, kind: "ROLLBACK", rollbackSourceId: sourceId, idempotencyKey });
    if (begun.reused && begun.finishedAt) return { deploymentId: begun.deploymentId, reused: true };
    if (!begun.rollbackTarget) throw fail("ROLLBACK_TARGET_INVALID", "The selected deployment is not eligible for rollback.");
    const cloudflareTarget = begun.rollbackTarget.provider === "cloudflare" && Boolean(begun.rollbackTarget.artifactKey);
    if (!this.running.has(begun.deploymentId)) {
      const job = cloudflareTarget ? () => this.activateCloudflareRollback(claims, coreAppId, begun) : () => this.activateRollback(claims, coreAppId, begun);
      this.run(begun.deploymentId, job, begun.lastEventSeq ?? 1);
    }
    return { deploymentId: begun.deploymentId, reused: begun.reused };
  }

  /** Takes the site down. Dev mode closes the deployment URL again instead of deleting any route. */
  async unpublish(claims: PublishClaims, coreAppId: number, idempotencyKey: string): Promise<void> {
    const { backend, vercel } = this.options;
    const input = { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId, idempotencyKey };
    const begun = await backend.call<{ slug: string }>("unpublish/begin", input);
    let prior: RouteRecord | undefined;
    try {
      const app = await backend.call<RepoInfo>("repository-info", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId });
      const routes = this.options.routes;
      if (routes) {
        // Take the hostname down first and prove it is gone; only then is the app unpublished.
        prior = await this.readRoute(begun.slug);
        await routes.store.delete(`routes/${begun.slug}.json`);
        await this.waitForHost(begun.slug, (response) => !response.headers.has("x-seltra-deployment"), "HOSTNAME_VERIFY_FAILED", "The public hostname still has an active Seltra deployment route.");
      }
      // A Vercel-era project is closed too, so its deployment URL stops answering.
      if (app.vercelProjectId && vercel) await vercel.setPublicAccess(app.vercelProjectId, false);
    } catch (error) {
      if (prior) await this.restoreRoute(begun.slug, prior).catch(() => undefined);
      throw fail(codeOf(error), "The application could not be unpublished safely.");
    }
    await backend.call("unpublish/finish", input);
  }

  /**
   * Changes the address of a LIVE site without taking it down. The new hostname is bound to the SAME deployment and
   * proven to serve it, the change is recorded with the Backend, and only then is the old hostname retired. Any
   * failure before the Backend commit removes the new route again and leaves the old address exactly as it was.
   */
  async rename(claims: PublishClaims, coreAppId: number, newSlug: string): Promise<{ slug: string; previousSlug: string }> {
    const { backend } = this.options;
    const input = { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId, newSlug };
    // The Backend checks ownership, the format, reserved names and that nobody else holds (or held) the address.
    const begun = await backend.call<{ slug: string; live: boolean; unchanged?: boolean }>("rename/begin", input);
    if (begun.unchanged) return { slug: begun.slug, previousSlug: begun.slug };
    const routes = this.options.routes;
    const moveRoute = Boolean(routes && begun.live);
    const newKey = `routes/${newSlug}.json`;
    const newPrevKey = `routes/${newSlug}.prev.json`;
    const removeNew = async () => {
      if (!routes) return;
      await routes.store.delete(newKey).catch(() => undefined);
      await routes.store.delete(newPrevKey).catch(() => undefined);
    };
    if (routes && moveRoute) {
      const current = await this.readRoute(begun.slug);
      if (!current) throw fail("ROUTE_MISSING", "The live address could not be found, so it was not changed.");
      if (await this.readRoute(newSlug)) throw fail("SLUG_TAKEN", "That address is already taken. Please choose another.");
      const previous = await this.readRouteObject(`routes/${begun.slug}.prev.json`);
      try {
        // Keep the rollback copy with the site, then bind the new hostname to the deployment that is live right now.
        if (previous) await routes.store.put(newPrevKey, Buffer.from(JSON.stringify({ ...previous, slug: newSlug })), "application/json");
        await routes.store.put(newKey, Buffer.from(JSON.stringify({ ...current, slug: newSlug, updatedAt: new Date().toISOString() })), "application/json");
        await this.waitForHost(newSlug, (response) => response.status === 200 && response.headers.get("x-seltra-deployment") === current.deploymentId, "HOSTNAME_VERIFY_FAILED", "The new address did not confirm the live site, so it was not changed.");
      } catch (error) {
        await removeNew();
        throw fail(codeOf(error), error instanceof PublishFailure ? error.message : "The address could not be changed safely.");
      }
    }
    try {
      await backend.call("rename/finish", input);
    } catch (error) {
      await removeNew();
      throw error;
    }
    // The new address is live and recorded: retire the old one.
    if (routes && moveRoute) {
      await routes.store.delete(`routes/${begun.slug}.json`).catch((e) => this.log({ event: "rename_old_route_delete_failed", code: codeOf(e) }));
      await routes.store.delete(`routes/${begun.slug}.prev.json`).catch(() => undefined);
    }
    this.log({ event: "publish_renamed", routed: moveRoute });
    return { slug: newSlug, previousSlug: begun.slug };
  }

  /**
   * Operator migration: rebuilds the revision that is live at `<slug>` on Cloudflare and switches the hostname to it.
   * The merchant's workspace is never touched and nothing new is published: the source is pinned to the live commit.
   * Returns at once; poll `migrationStatus(slug)`.
   */
  async migrate(slug: string, options: { force?: boolean } = {}): Promise<MigrationState> {
    const cloudflare = this.options.cloudflare;
    if (!cloudflare) throw fail("PROVIDER_UNAVAILABLE", "Cloudflare hosting is not configured.");
    const current = this.migrations.get(slug);
    if (current?.state === "running") return current;
    const route = await this.readRoute(slug);
    if (!route) throw fail("ROUTE_MISSING", "That address has no live route.");
    // `force` rebuilds a site that is already on Cloudflare (for example after a lost artifact).
    if (route.provider === "cloudflare" && !options.force) {
      const skipped: MigrationState = { slug, state: "skipped", deploymentId: route.deploymentId, message: "Already served by Cloudflare." };
      this.migrations.set(slug, skipped);
      return skipped;
    }
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
    const begun = await this.options.backend.call<MigrationBegun>("migration/begin", { tenantAppId: route.appId, slug, sourceSha: route.sha, idempotencyKey: `migrate-cloudflare-${route.sha.slice(0, 12)}-${stamp}` });
    const state: MigrationState = { slug, deploymentId: begun.deploymentId, state: "running" };
    this.migrations.set(slug, state);
    const started = Date.now();
    if (!this.running.has(begun.deploymentId))
      this.run(begun.deploymentId, async () => {
        const ok = await this.migrateJob(begun);
        this.migrations.set(slug, { slug, deploymentId: begun.deploymentId, state: ok.live ? "live" : "failed", ...(ok.code ? { code: ok.code, message: ok.message } : {}), durationMs: Date.now() - started });
      }, begun.lastEventSeq ?? 1);
    return state;
  }

  migrationStatus(slug: string): MigrationState | undefined { return this.migrations.get(slug); }

  private seq = new Map<string, number>();
  private status = new Map<string, string>();

  private run(id: string, job: () => Promise<void>, lastSeq: number): void {
    this.running.add(id);
    this.seq.set(id, lastSeq);
    this.status.set(id, "QUEUED");
    void job()
      .catch((error) => this.log({ event: "publish_job_crashed", deploymentId: id, code: codeOf(error) }))
      .finally(() => { this.running.delete(id); this.seq.delete(id); this.status.delete(id); });
  }

  private async progress(id: string, requested: string, message: string, patch?: Record<string, unknown>): Promise<void> {
    const seq = (this.seq.get(id) ?? 1) + 1;
    const current = this.status.get(id) ?? requested;
    const status = (STATUS_RANK[requested] ?? 0) < (STATUS_RANK[current] ?? 0) ? current : requested;
    await this.options.backend.call("progress", { deploymentId: id, seq, status, message: message.slice(0, 500), ...(patch ? { patch } : {}) });
    this.seq.set(id, seq);
    this.status.set(id, status);
  }

  /** Saves the workspace, proves the private GitHub revision and checks project services. Shared by both hosts. */
  private async prepareSource(id: string, claims: PublishClaims, coreAppId: number, source: PublishSource): Promise<{ info: RepoInfo; sourceSha: string; services: ServicesConfig }> {
    const { backend } = this.options;
    await this.progress(id, "PREPARING_WORKSPACE", "Preparing the workspace.");
    await this.progress(id, "SAVING_SOURCE", "Saving the application source to its private repository.");
    const saved = await source.saveNow().catch((error) => { throw fail(codeOf(error) === "INTERNAL" ? "SOURCE_NOT_SAVED" : codeOf(error), "The application source could not be saved."); });
    const info = await backend.call<RepoInfo>("repository-info", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId });
    const sourceSha = info.lastPushedSha;
    const savedSha = saved.find((item) => item.appId === coreAppId)?.sha;
    if (!info.githubRepoId || !info.githubRepoFullName || info.githubRepoVisibility !== "private" || !sourceSha)
      throw fail("SOURCE_NOT_SAVED", "A verified private GitHub source revision is required before deployment.");
    if (savedSha && savedSha !== sourceSha) throw fail("SHA_MISMATCH", "The saved revision does not match the one recorded for this app.");
    // Apps that declare data/auth must never go live without their services: fail early with an actionable error.
    const services = await backend.call<ServicesConfig>("services-config", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId });
    if (services.required && !services.ready) throw fail("PROJECT_SERVICES_NOT_READY", services.message ?? "This app needs project services that are not ready. Retry from the dashboard once they are available.");
    return { info, sourceSha, services };
  }

  // ---- Cloudflare ------------------------------------------------------------------------------------------

  private async publishCloudflare(claims: PublishClaims, coreAppId: number, begun: Begun, source: PublishSource): Promise<void> {
    const id = begun.deploymentId;
    const started = Date.now();
    try {
      if (!source.buildSite) throw fail("PROVIDER_UNAVAILABLE", "This workspace cannot build for Cloudflare hosting.");
      const { info, sourceSha, services } = await this.prepareSource(id, claims, coreAppId, source);
      const env = this.buildEnv(begun.slug, services);
      const artifactKey = artifactKeyFor(info.tenantAppId, id);
      await this.progress(id, "BUILDING", "Building the application.", { provider: "cloudflare", sourceCommitSha: sourceSha });
      const artifact = await source.buildSite({ coreAppId, deploymentId: id, artifactKey, sourceSha, env, onStage: (_stage, message) => this.progress(id, "BUILDING", message).catch(() => undefined) });
      await this.goLiveCloudflare(id, begun.slug, { tenantId: info.tenantId ?? "", appId: info.tenantAppId }, sourceSha, artifact, started);
    } catch (error) {
      await this.finishFailed(id, error);
    }
  }

  private async migrateJob(begun: MigrationBegun): Promise<{ live: boolean; code?: string; message?: string }> {
    const cloudflare = this.options.cloudflare!;
    const id = begun.deploymentId;
    const { context } = begun;
    const started = Date.now();
    try {
      await this.progress(id, "PREPARING_WORKSPACE", "Preparing a clean build environment.");
      const services = await this.options.backend.call<ServicesConfig>("services-config", { userId: context.ownerId, workspaceKey: context.workspaceKey, coreAppId: context.coreAppId });
      if (services.required && !services.ready) throw fail("PROJECT_SERVICES_NOT_READY", services.message ?? "This app needs project services that are not ready.");
      const env = this.buildEnv(begun.slug, services);
      const artifactKey = artifactKeyFor(context.tenantAppId, id);
      await this.progress(id, "BUILDING", "Building the live revision.", { provider: "cloudflare", sourceCommitSha: context.sourceSha });
      const artifact = await cloudflare.buildFromRevision({
        deploymentId: id, artifactKey, repoFullName: context.githubRepoFullName, branch: context.githubDefaultBranch || "main", sha: context.sourceSha, env,
        onStage: (_stage, message) => this.progress(id, "BUILDING", message).catch(() => undefined),
      });
      await this.goLiveCloudflare(id, begun.slug, { tenantId: context.tenantId, appId: context.tenantAppId }, context.sourceSha, artifact, started);
      return { live: true };
    } catch (error) {
      await this.finishFailed(id, error);
      return { live: false, code: codeOf(error), message: error instanceof Error ? error.message.slice(0, 300) : undefined };
    }
  }

  private buildEnv(slug: string, services: ServicesConfig): Record<string, string> {
    const env = publicBuildEnv(this.options.publicApiUrl, slug, services.required ? services.env ?? {} : {});
    if (!Object.keys(env).length) this.log({ event: "publish_public_api_missing" });
    return env;
  }

  /** Verify the stored artifact, bind the hostname, prove it serves this deployment, then report LIVE. */
  private async goLiveCloudflare(id: string, slug: string, ids: { tenantId: string; appId: string }, sourceSha: string, artifact: SiteArtifact, started: number): Promise<void> {
    const cloudflare = this.options.cloudflare!;
    await this.progress(id, "BUILDING", "Application built.", {
      artifactKey: artifact.key, artifactChecksum: artifact.checksum, artifactFiles: artifact.files, artifactBytes: artifact.bytes,
      timings: { ...artifact.timings, provider: "cloudflare" },
    });
    await this.progress(id, "VERIFYING", "Checking the deployment before it goes live.");
    const manifest = await cloudflare.readManifest(artifact.key);
    if (!manifest || manifest.sourceSha !== sourceSha || manifest.entry !== artifact.entry) throw fail("ARTIFACT_INVALID", "The stored application did not verify.");
    const now = new Date().toISOString();
    await this.progress(id, "VERIFYING", "VERIFYING", { healthStatus: "PASSED", healthCheckedAt: now, verifiedAt: now });
    await this.progress(id, "ACTIVATING", "Activating the verified deployment.");
    let activated = false;
    let priorRoute: RouteRecord | undefined;
    try {
      const activation = await this.activate({ v: 2, provider: "cloudflare", slug, tenantId: ids.tenantId, appId: ids.appId, deploymentId: id, site: artifact.key, entry: manifest.entry, sha: sourceSha });
      activated = activation.activated;
      priorRoute = activation.prior;
      await this.options.backend.call("finish", { deploymentId: id, outcome: "LIVE" });
    } catch (error) {
      if (activated) await this.restoreRoute(slug, priorRoute).catch(() => undefined);
      throw error;
    }
    this.log({ event: "publish_live", provider: "cloudflare", deploymentId: id, route: `${slug}.${this.options.routes!.rootDomain}`, sha: sourceSha.slice(0, 12), files: artifact.files, bytes: artifact.bytes, timings: artifact.timings, durationMs: Date.now() - started });
    await this.pruneArtifacts(ids.appId);
  }

  private async activateCloudflareRollback(claims: PublishClaims, coreAppId: number, begun: Begun): Promise<void> {
    const cloudflare = this.options.cloudflare;
    const id = begun.deploymentId;
    let activated = false;
    let priorRoute: RouteRecord | undefined;
    try {
      if (!cloudflare) throw fail("PROVIDER_UNAVAILABLE", "Cloudflare hosting is not configured.");
      const target = begun.rollbackTarget!;
      await this.progress(id, "VERIFYING", "Checking the selected saved deployment.");
      const manifest = await cloudflare.readManifest(String(target.artifactKey));
      if (!manifest) throw fail("ROLLBACK_TARGET_INVALID", "The selected deployment is no longer available.");
      const now = new Date().toISOString();
      await this.progress(id, "VERIFYING", "VERIFYING", { provider: "cloudflare", artifactKey: manifest.artifactKey, healthStatus: "PASSED", healthCheckedAt: now, verifiedAt: now });
      await this.progress(id, "ACTIVATING", "Restoring the selected deployment.");
      const app = await this.options.backend.call<RepoInfo>("repository-info", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId });
      const activation = await this.activate({ v: 2, provider: "cloudflare", slug: begun.slug, tenantId: app.tenantId ?? "", appId: app.tenantAppId, deploymentId: id, site: manifest.artifactKey, entry: manifest.entry, sha: manifest.sourceSha });
      activated = activation.activated;
      priorRoute = activation.prior;
      await this.options.backend.call("finish", { deploymentId: id, outcome: "LIVE" });
    } catch (error) {
      if (activated) await this.restoreRoute(begun.slug, priorRoute).catch(() => undefined);
      await this.finishFailed(id, error);
    }
  }

  private async pruneArtifacts(tenantAppId: string): Promise<void> {
    const cloudflare = this.options.cloudflare;
    if (!cloudflare) return;
    try {
      const { keys } = await this.options.backend.call<{ keys: string[] }>("artifacts/retained", { tenantAppId });
      const { deleted } = await cloudflare.prune(tenantAppId, keys);
      if (deleted) this.log({ event: "publish_artifacts_pruned", deleted });
    } catch (error) {
      this.log({ event: "publish_artifacts_prune_failed", code: codeOf(error) });
    }
  }

  // ---- Vercel (legacy) -----------------------------------------------------------------------------------

  private async publish(claims: PublishClaims, coreAppId: number, begun: Begun, source: PublishSource): Promise<void> {
    const { backend } = this.options;
    const id = begun.deploymentId;
    const started = Date.now();
    let activated = false;
    let priorRoute: RouteRecord | undefined;
    try {
      const vercel = this.requireVercel();
      const { info, sourceSha, services } = await this.prepareSource(id, claims, coreAppId, source);
      await this.progress(id, "BUILDING", "Preparing a pinned deployment.");
      const project = await vercel.ensureProject({ tenantAppId: info.tenantAppId, repoFullName: info.githubRepoFullName!, repoId: info.githubRepoId! });
      await backend.call("project", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId, projectId: project.id, projectName: project.name });
      await this.progress(id, "BUILDING", "BUILDING", { vercelProjectId: project.id });
      // The published site reads its store through the public API; without a public https API address (plain
      // local dev) the build variables are left unset and the site is the static app only.
      if (/^https:\/\//i.test(this.options.publicApiUrl)) await vercel.setPublicEnvironment(project.id, { apiUrl: this.options.publicApiUrl, storeSlug: begun.slug }, services.required ? services.env ?? {} : {});
      else this.log({ event: "publish_public_api_missing", deploymentId: id });
      await vercel.setPublicAccess(project.id, true);
      let deployment: VercelDeployment | undefined = await vercel.findDeploymentBySeltraId(project.id, id);
      if (!deployment) deployment = await vercel.createDeployment({ project, repoId: info.githubRepoId!, sourceSha, seltraDeploymentId: id, tenantAppId: info.tenantAppId });
      await this.progress(id, "BUILDING", "BUILDING", { vercelDeploymentId: deployment.id, vercelOrigin: originOf(deployment.url), sourceCommitSha: sourceSha });
      let chain = Promise.resolve();
      deployment = await vercel.waitUntilReady(deployment.id, sourceSha, (this.options.deployTimeoutMs ?? 10 * 60_000), (line) => { chain = chain.then(() => this.progress(id, "BUILDING", line).catch(() => undefined)); });
      await chain;
      if (deployment.readyState !== "READY" || deployment.gitSource?.sha !== sourceSha) throw fail("SHA_MISMATCH", "The ready Vercel deployment does not match the saved GitHub revision.");

      const origin = originOf(deployment.url);
      await this.progress(id, "VERIFYING", "Checking the deployment before it goes live.");
      await this.healthCheck(origin);
      const now = new Date().toISOString();
      await this.progress(id, "VERIFYING", "VERIFYING", { vercelOrigin: origin, sourceCommitSha: sourceSha, healthStatus: "PASSED", healthCheckedAt: now, verifiedAt: now });
      await this.progress(id, "ACTIVATING", "Activating the verified deployment.");
      const activation = await this.activate({ slug: begun.slug, tenantId: info.tenantId ?? "", appId: info.tenantAppId, origin, deploymentId: id, vercelDeploymentId: deployment.id, sha: sourceSha });
      activated = activation.activated;
      priorRoute = activation.prior;
      await backend.call("finish", { deploymentId: id, outcome: "LIVE" });
      this.log({ event: "publish_live", provider: "vercel", deploymentId: id, origin, route: this.options.routes ? `${begun.slug}.${this.options.routes.rootDomain}` : "direct", sha: sourceSha.slice(0, 12), durationMs: Date.now() - started });
    } catch (error) {
      if (activated) await this.restoreRoute(begun.slug, priorRoute).catch(() => undefined);
      await this.finishFailed(id, error);
    }
  }

  private async activateRollback(claims: PublishClaims, coreAppId: number, begun: Begun): Promise<void> {
    const { backend } = this.options;
    const id = begun.deploymentId;
    let activated = false;
    let priorRoute: RouteRecord | undefined;
    try {
      const vercel = this.requireVercel();
      const target = begun.rollbackTarget!;
      if (!target.vercelDeploymentId) throw fail("ROLLBACK_TARGET_INVALID", "The selected deployment is no longer available.");
      const deployment = await vercel.getDeployment(target.vercelDeploymentId);
      if (deployment.readyState !== "READY") throw fail("ROLLBACK_TARGET_INVALID", "The selected deployment is no longer available.");
      const origin = originOf(deployment.url);
      await this.progress(id, "VERIFYING", "Checking the selected saved deployment.");
      await this.healthCheck(origin);
      const now = new Date().toISOString();
      await this.progress(id, "VERIFYING", "VERIFYING", { vercelDeploymentId: deployment.id, vercelOrigin: origin, healthStatus: "PASSED", healthCheckedAt: now, verifiedAt: now });
      await this.progress(id, "ACTIVATING", "Restoring the selected deployment.");
      const app = await backend.call<RepoInfo>("repository-info", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId });
      const activation = await this.activate({ slug: begun.slug, tenantId: app.tenantId ?? "", appId: app.tenantAppId, origin, deploymentId: id, vercelDeploymentId: deployment.id, sha: String(deployment.gitSource?.sha ?? "") });
      activated = activation.activated;
      priorRoute = activation.prior;
      await backend.call("finish", { deploymentId: id, outcome: "LIVE" });
    } catch (error) {
      if (activated) await this.restoreRoute(begun.slug, priorRoute).catch(() => undefined);
      await this.finishFailed(id, error);
    }
  }

  // ---- Routing --------------------------------------------------------------------------------------------

  /**
   * Binds the public hostname to the verified deployment (route record in R2) and proves the hostname serves it.
   * For Cloudflare-hosted sites the main module is fetched through the hostname too, so a route that serves HTML but
   * not the application never counts as live. Dev mode (no route store) has nothing to bind.
   */
  private async activate(next: NewRoute): Promise<{ activated: boolean; prior?: RouteRecord }> {
    const routes = this.options.routes;
    if (!routes) return { activated: false };
    const current = await this.readRoute(next.slug);
    const prior = current?.deploymentId === next.deploymentId ? await this.readRouteObject(`routes/${next.slug}.prev.json`) : current;
    if (current && current.deploymentId !== next.deploymentId)
      await routes.store.put(`routes/${next.slug}.prev.json`, Buffer.from(JSON.stringify(current)), "application/json");
    const record = { ...next, updatedAt: new Date().toISOString() } as RouteRecord;
    await routes.store.put(`routes/${next.slug}.json`, Buffer.from(JSON.stringify(record)), "application/json");
    try {
      await this.waitForHost(next.slug, (response) => response.status === 200 && response.headers.get("x-seltra-deployment") === next.deploymentId, "HOSTNAME_VERIFY_FAILED", "The public app hostname did not confirm the new deployment.");
      if (record.provider === "cloudflare")
        await this.waitForHost(next.slug, (response) => response.status === 200 && response.headers.get("x-seltra-deployment") === next.deploymentId && /javascript/i.test(response.headers.get("content-type") ?? ""), "HOSTNAME_VERIFY_FAILED", "The public app hostname did not serve the application script.", `/${record.entry}`);
    } catch (error) {
      // The route was written but never proved itself: put back exactly what was live before.
      await this.restoreRoute(next.slug, prior).catch(() => undefined);
      throw error;
    }
    return { activated: true, ...(prior ? { prior } : {}) };
  }

  private async waitForHost(slug: string, ok: (response: Response) => boolean, code: string, message: string, path = "/"): Promise<void> {
    const routes = this.options.routes!;
    const url = `https://${slug}.${routes.rootDomain}${path}`;
    const deadline = Date.now() + (this.options.hostVerifyTimeoutMs ?? 60_000);
    while (Date.now() < deadline) {
      try {
        if (ok(await this.fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) }))) return;
      } catch { /* the route may still be propagating */ }
      await this.sleep(1_000);
    }
    throw fail(code, message);
  }

  private async readRoute(slug: string): Promise<RouteRecord | undefined> { return this.readRouteObject(`routes/${slug}.json`); }

  private async readRouteObject(key: string): Promise<RouteRecord | undefined> {
    try { return JSON.parse((await this.options.routes!.store.get(key)).toString("utf8")) as RouteRecord; }
    catch { return undefined; }
  }

  private async restoreRoute(slug: string, prior?: RouteRecord): Promise<void> {
    const store = this.options.routes?.store;
    if (!store) return;
    if (prior) await store.put(`routes/${slug}.json`, Buffer.from(JSON.stringify(prior)), "application/json");
    else await store.delete(`routes/${slug}.json`);
  }

  private async finishFailed(id: string, error: unknown): Promise<void> {
    const code = codeOf(error);
    const tail = typeof (error as { buildLogTail?: unknown })?.buildLogTail === "string" ? (error as { buildLogTail: string }).buildLogTail : undefined;
    const message = error instanceof Error ? error.message.slice(0, 500) : "The publish operation failed.";
    this.log({ event: "publish_failed", deploymentId: id, code });
    await this.options.backend.call("finish", { deploymentId: id, outcome: "FAILED", errorCode: code, errorMessage: message, ...(tail ? { buildLogTail: tail } : {}) }).catch((e) => this.log({ event: "publish_finish_failed", deploymentId: id, code: codeOf(e) }));
  }

  private async healthCheck(origin: string): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const response = await this.fetcher(`https://${origin}/`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
        const body = await response.text();
        if (response.status === 200 && (response.headers.get("content-type") ?? "").toLowerCase().includes("text/html") && Buffer.byteLength(body) >= 200 && !response.headers.has("x-vercel-error")) return;
      } catch { /* retry the immutable origin */ }
      if (attempt < 4) await this.sleep(5_000);
    }
    throw fail("HEALTHCHECK_FAILED", "The deployment did not pass its health check (it may still be protected by a login).");
  }
}

export function originOf(value: string | null | undefined): string {
  if (typeof value !== "string") throw fail("VERCEL_ERROR", "Vercel returned a deployment without a hostname.");
  const host = value.replace(/^https?:\/\//i, "").replace(/\/$/, "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*\.vercel\.app$/.test(host)) throw fail("VERCEL_ERROR", "Vercel returned an invalid deployment hostname.");
  return host;
}
