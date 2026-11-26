import type { VercelDeployment, VercelPublisher } from "./vercel.js";

/**
 * Publish for core (Step 3E). The source of truth is the sha-verified save to the private GitHub
 * repository (Durability); this file only turns that sha into a Vercel deployment and records each step
 * with the Backend, which owns the deployment rows, quotas, idempotency and history.
 *
 * Dev mode (`direct`): the shareable address is the Vercel deployment URL itself. No route record is
 * written under the Seltra root domain, so a dev publish can never touch a real store address.
 */

export type PublishBackend = {
  call<T = Record<string, unknown>>(route: string, payload: Record<string, unknown>): Promise<T>;
};

export type PublishSource = {
  /** Save the workspace to GitHub now and return the confirmed revision per app. */
  saveNow(): Promise<Array<{ appId: number; sha: string }>>;
};

export type PublishClaims = { sub: string; coreWorkspaceKey: string; storeSlug: string };

type Begun = { deploymentId: string; reused: boolean; status?: string; finishedAt?: string | null; slug: string; lastEventSeq?: number; rollbackTarget?: { id: string; vercelOrigin: string; vercelDeploymentId: string } };
type RepoInfo = { tenantAppId: string; tenantId?: string; githubRepoId?: string | null; githubRepoFullName?: string | null; githubRepoVisibility?: string | null; lastPushedSha?: string | null; vercelProjectId?: string | null };

const STATUS_RANK: Record<string, number> = { QUEUED: 0, PREPARING_WORKSPACE: 1, SAVING_SOURCE: 2, BUILDING: 3, VERIFYING: 4, ACTIVATING: 5, LIVE: 6, FAILED: 6 };

/** Where the public hostname is bound to a deployment: `routes/<slug>.json` in the routes bucket, read by the subdomain router Worker. */
export type RouteStore = {
  put(key: string, data: Buffer, contentType?: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
};

export type RouteRecord = { slug: string; tenantId: string; appId: string; origin: string; deploymentId: string; vercelDeploymentId: string; sha: string; updatedAt: string };

export type PublishOptions = {
  /** Present = publish to `<slug>.<rootDomain>`; absent = dev mode, the Vercel URL is the address. */
  routes?: { store: RouteStore; rootDomain: string };
  vercel: VercelPublisher;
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

export class PublishOrchestrator {
  private readonly running = new Set<string>();
  private readonly fetcher: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: PublishOptions) {
    this.fetcher = options.fetcher ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private log(record: Record<string, unknown>) { (this.options.log ?? ((r) => console.info(JSON.stringify(r))))(record); }

  /** Registers the deployment with the Backend (idempotent per key) and runs it in the background. */
  async start(claims: PublishClaims, coreAppId: number, idempotencyKey: string, source: PublishSource, confirmReplaceLegacy = false): Promise<{ deploymentId: string; reused: boolean }> {
    const { backend } = this.options;
    await backend.call("active-run", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey });
    const begun = await backend.call<Begun>("begin", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId, idempotencyKey, confirmReplaceLegacy });
    if (begun.reused && begun.finishedAt) return { deploymentId: begun.deploymentId, reused: true };
    // A retry of the same key while the first attempt is still running must not start a second one.
    if (!this.running.has(begun.deploymentId)) this.run(begun.deploymentId, () => this.publish(claims, coreAppId, begun, source), begun.lastEventSeq ?? 1);
    return { deploymentId: begun.deploymentId, reused: begun.reused };
  }

  async rollback(claims: PublishClaims, coreAppId: number, sourceId: string, idempotencyKey: string): Promise<{ deploymentId: string; reused: boolean }> {
    const { backend } = this.options;
    await backend.call("active-run", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey });
    const begun = await backend.call<Begun>("begin", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId, kind: "ROLLBACK", rollbackSourceId: sourceId, idempotencyKey });
    if (begun.reused && begun.finishedAt) return { deploymentId: begun.deploymentId, reused: true };
    if (!begun.rollbackTarget) throw fail("ROLLBACK_TARGET_INVALID", "The selected deployment is not eligible for rollback.");
    if (!this.running.has(begun.deploymentId)) this.run(begun.deploymentId, () => this.activateRollback(claims, coreAppId, begun), begun.lastEventSeq ?? 1);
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
      if (app.vercelProjectId) await vercel.setPublicAccess(app.vercelProjectId, false);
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

  private async publish(claims: PublishClaims, coreAppId: number, begun: Begun, source: PublishSource): Promise<void> {
    const { backend, vercel } = this.options;
    const id = begun.deploymentId;
    const started = Date.now();
    let activated = false;
    let priorRoute: RouteRecord | undefined;
    try {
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
      const services = await backend.call<{ required?: boolean; ready?: boolean; env?: Record<string, string>; errorCode?: string; message?: string }>("services-config", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId });
      if (services.required && !services.ready) throw fail("PROJECT_SERVICES_NOT_READY", services.message ?? "This app needs project services that are not ready. Retry from the dashboard once they are available.");
      await this.progress(id, "BUILDING", "Preparing a pinned deployment.");
      const project = await vercel.ensureProject({ tenantAppId: info.tenantAppId, repoFullName: info.githubRepoFullName, repoId: info.githubRepoId });
      await backend.call("project", { userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId, projectId: project.id, projectName: project.name });
      await this.progress(id, "BUILDING", "BUILDING", { vercelProjectId: project.id });
      // The published site reads its store through the public API; without a public https API address (plain
      // local dev) the build variables are left unset and the site is the static app only.
      if (/^https:\/\//i.test(this.options.publicApiUrl)) await vercel.setPublicEnvironment(project.id, { apiUrl: this.options.publicApiUrl, storeSlug: begun.slug }, services.required ? services.env ?? {} : {});
      else this.log({ event: "publish_public_api_missing", deploymentId: id });
      await vercel.setPublicAccess(project.id, true);
      let deployment: VercelDeployment | undefined = await vercel.findDeploymentBySeltraId(project.id, id);
      if (!deployment) deployment = await vercel.createDeployment({ project, repoId: info.githubRepoId, sourceSha, seltraDeploymentId: id, tenantAppId: info.tenantAppId });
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
      this.log({ event: "publish_live", deploymentId: id, origin, route: this.options.routes ? `${begun.slug}.${this.options.routes.rootDomain}` : "direct", sha: sourceSha.slice(0, 12), durationMs: Date.now() - started });
    } catch (error) {
      if (activated) await this.restoreRoute(begun.slug, priorRoute).catch(() => undefined);
      await this.finishFailed(id, error);
    }
  }

  private async activateRollback(claims: PublishClaims, coreAppId: number, begun: Begun): Promise<void> {
    const { backend, vercel } = this.options;
    const id = begun.deploymentId;
    let activated = false;
    let priorRoute: RouteRecord | undefined;
    try {
      const target = begun.rollbackTarget!;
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

  /**
   * Binds the public hostname to the verified deployment (route record in R2) and proves the hostname
   * serves it. Dev mode (no route store) has nothing to bind: the deployment URL is the address.
   */
  private async activate(next: Omit<RouteRecord, "updatedAt">): Promise<{ activated: boolean; prior?: RouteRecord }> {
    const routes = this.options.routes;
    if (!routes) return { activated: false };
    const current = await this.readRoute(next.slug);
    const prior = current?.deploymentId === next.deploymentId ? await this.readRouteObject(`routes/${next.slug}.prev.json`) : current;
    if (current && current.deploymentId !== next.deploymentId)
      await routes.store.put(`routes/${next.slug}.prev.json`, Buffer.from(JSON.stringify(current)), "application/json");
    const record: RouteRecord = { ...next, updatedAt: new Date().toISOString() };
    await routes.store.put(`routes/${next.slug}.json`, Buffer.from(JSON.stringify(record)), "application/json");
    try {
      await this.waitForHost(next.slug, (response) => response.status === 200 && response.headers.get("x-seltra-deployment") === next.deploymentId, "HOSTNAME_VERIFY_FAILED", "The public app hostname did not confirm the new deployment.");
    } catch (error) {
      // The route was written but never proved itself: put back exactly what was live before.
      await this.restoreRoute(next.slug, prior).catch(() => undefined);
      throw error;
    }
    return { activated: true, ...(prior ? { prior } : {}) };
  }

  private async waitForHost(slug: string, ok: (response: Response) => boolean, code: string, message: string): Promise<void> {
    const routes = this.options.routes!;
    const url = `https://${slug}.${routes.rootDomain}/`;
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
