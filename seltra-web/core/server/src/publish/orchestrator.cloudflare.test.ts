import { describe, expect, it, vi } from "vitest";
import { PublishOrchestrator, type CloudflareHosting, type PublishBackend, type PublishSource } from "./orchestrator.js";
import type { SiteArtifact, SiteManifest } from "./site_build.js";

const SHA = "a".repeat(40);
const claims = { sub: "user-1", coreWorkspaceKey: "abc123def456", storeSlug: "demo" };
const KEY = "sites/ta-1/dep-cf-1";
const ARTIFACT: SiteArtifact = { key: KEY, checksum: "c".repeat(64), files: 4, bytes: 1234, entry: "assets/index-abc.js", timings: { buildMs: 900 } };

function setup(overrides: { buildFails?: boolean; hostServes?: boolean; entryServes?: boolean; manifest?: Partial<SiteManifest> | null; prior?: Record<string, unknown>; rollbackTarget?: Record<string, unknown>; liveRoute?: Record<string, unknown> } = {}) {
  const calls: Array<{ route: string; payload: Record<string, unknown> }> = [];
  const backend: PublishBackend = {
    call: vi.fn(async (route: string, payload: Record<string, unknown>) => {
      calls.push({ route, payload });
      if (route === "services-config") return {};
      if (route === "begin") return { deploymentId: "dep-cf-1", reused: false, slug: "demo", lastEventSeq: 1, ...(overrides.rollbackTarget ? { rollbackTarget: overrides.rollbackTarget } : {}) };
      if (route === "migration/begin")
        return { deploymentId: "dep-cf-1", reused: false, slug: "demo", lastEventSeq: 1, context: { tenantAppId: "ta-1", tenantId: "t-1", coreAppId: 1, ownerId: "user-1", workspaceKey: "abc123def456", githubRepoFullName: "Seltra-Cloud/seltra-x", githubDefaultBranch: "main", sourceSha: SHA } };
      if (route === "repository-info") return { tenantAppId: "ta-1", tenantId: "t-1", githubRepoId: "99", githubRepoFullName: "Seltra-Cloud/seltra-x", githubRepoVisibility: "private", lastPushedSha: SHA };
      if (route === "artifacts/retained") return { keys: [KEY] };
      return {};
    }) as PublishBackend["call"],
  };
  const objects = new Map<string, Buffer>();
  if (overrides.prior) objects.set("routes/demo.json", Buffer.from(JSON.stringify(overrides.prior)));
  if (overrides.liveRoute) objects.set("routes/demo.json", Buffer.from(JSON.stringify(overrides.liveRoute)));
  const store = {
    put: vi.fn(async (key: string, data: Buffer) => { objects.set(key, data); }),
    get: vi.fn(async (key: string) => { const found = objects.get(key); if (!found) throw new Error("missing"); return found; }),
    delete: vi.fn(async (key: string) => { objects.delete(key); }),
  };
  // The public hostname answers for whatever route record is current, like the router Worker.
  const fetcher = vi.fn(async (input: unknown) => {
    const url = new URL(String(input));
    const route = objects.get("routes/demo.json");
    const record = route ? (JSON.parse(route.toString()) as { deploymentId: string; entry?: string }) : undefined;
    const headers: Record<string, string> = { "content-type": url.pathname === "/" ? "text/html" : "text/javascript" };
    if (record && overrides.hostServes !== false && (url.pathname === "/" || overrides.entryServes !== false)) headers["x-seltra-deployment"] = record.deploymentId;
    return new Response("ok", { status: 200, headers });
  }) as unknown as typeof fetch;
  const manifest: SiteManifest | undefined = overrides.manifest === null ? undefined : { version: 1, artifactKey: KEY, sourceSha: SHA, createdAt: "2026-12-01T00:00:00Z", entry: "assets/index-abc.js", bytes: 1234, files: { "index.html": { size: 1, sha256: "d".repeat(64), type: "text/html" }, "assets/index-abc.js": { size: 1, sha256: "e".repeat(64), type: "text/javascript" } }, ...(overrides.manifest ?? {}) };
  const cloudflare: CloudflareHosting = {
    readManifest: vi.fn(async (key: string) => (manifest && key === manifest.artifactKey ? manifest : undefined)),
    buildFromRevision: vi.fn(async () => ARTIFACT),
    prune: vi.fn(async () => ({ deleted: 2 })),
  };
  const buildSite = vi.fn(async () => { if (overrides.buildFails) throw Object.assign(new Error("The application did not build."), { code: "BUILD_FAILED", buildLogTail: "error TS2304" }); return ARTIFACT; });
  const source: PublishSource = { saveNow: async () => [{ appId: 1, sha: SHA }], buildSite };
  const orchestrator = new PublishOrchestrator({ cloudflare, backend, publicApiUrl: "https://api.example.com/api/v5", routes: { store, rootDomain: "seltra.co" }, fetcher, sleep: async () => undefined, log: () => undefined, hostVerifyTimeoutMs: 50 });
  const finished = async () => { for (let i = 0; i < 100 && !calls.some((c) => c.route === "finish"); i += 1) await new Promise((r) => setTimeout(r, 5)); await new Promise((r) => setTimeout(r, 10)); };
  const route = () => { const value = objects.get("routes/demo.json"); return value ? JSON.parse(value.toString()) : undefined; };
  return { orchestrator, calls, cloudflare, buildSite, source, finished, route, objects };
}

const VERCEL_ROUTE = { slug: "demo", tenantId: "t-1", appId: "ta-1", origin: "app-ta-1-abc.vercel.app", deploymentId: "dep-old", vercelDeploymentId: "dpl_old123", sha: SHA, updatedAt: "2026-11-01T00:00:00Z" };

describe("publish orchestrator on Cloudflare", () => {
  it("builds in the workspace, records the artifact, binds the hostname and finishes LIVE after the entry script is served", async () => {
    const { orchestrator, calls, buildSite, source, finished, route, cloudflare } = setup();
    expect(orchestrator.provider).toBe("cloudflare");
    await orchestrator.start(claims, 1, "idem-key-cf-0001", source);
    await finished();
    expect(buildSite).toHaveBeenCalledWith(expect.objectContaining({ artifactKey: KEY, sourceSha: SHA, env: { VITE_SELTRA_API_URL: "https://api.example.com/api/v5", VITE_SELTRA_STORE_SLUG: "demo" } }));
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "LIVE" });
    const artifactPatch = calls.find((c) => c.route === "progress" && (c.payload.patch as Record<string, unknown> | undefined)?.artifactKey)?.payload.patch;
    expect(artifactPatch).toMatchObject({ artifactKey: KEY, artifactChecksum: "c".repeat(64), artifactFiles: 4, artifactBytes: 1234 });
    expect(route()).toMatchObject({ v: 2, provider: "cloudflare", site: KEY, entry: "assets/index-abc.js", deploymentId: "dep-cf-1", sha: SHA });
    expect(cloudflare.prune).toHaveBeenCalledWith("ta-1", [KEY]);
  });

  it("keeps the previous site when the build fails, with the log tail on the failure", async () => {
    const { orchestrator, calls, source, finished, route } = setup({ buildFails: true, prior: VERCEL_ROUTE });
    await orchestrator.start(claims, 1, "idem-key-cf-0002", source);
    await finished();
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "FAILED", errorCode: "BUILD_FAILED", buildLogTail: "error TS2304" });
    expect(route()).toEqual(VERCEL_ROUTE);
  });

  it("never goes live when the stored artifact does not verify", async () => {
    const { orchestrator, calls, source, finished, route } = setup({ manifest: { sourceSha: "f".repeat(40) }, prior: VERCEL_ROUTE });
    await orchestrator.start(claims, 1, "idem-key-cf-0003", source);
    await finished();
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "FAILED", errorCode: "ARTIFACT_INVALID" });
    expect(route()).toEqual(VERCEL_ROUTE);
  });

  it("puts the previous route back when the hostname serves HTML but not the application script", async () => {
    const { orchestrator, calls, source, finished, route } = setup({ entryServes: false, prior: VERCEL_ROUTE });
    await orchestrator.start(claims, 1, "idem-key-cf-0004", source);
    await finished();
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "FAILED", errorCode: "HOSTNAME_VERIFY_FAILED" });
    expect(route()).toEqual(VERCEL_ROUTE);
  });

  it("rolls back to a stored Cloudflare artifact without rebuilding", async () => {
    const { orchestrator, calls, buildSite, finished, route } = setup({ rollbackTarget: { id: "dep-older", provider: "cloudflare", artifactKey: KEY, sourceCommitSha: SHA } });
    await orchestrator.rollback(claims, 1, "dep-older", "idem-key-cf-0005");
    await finished();
    expect(buildSite).not.toHaveBeenCalled();
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "LIVE" });
    expect(route()).toMatchObject({ provider: "cloudflare", site: KEY, deploymentId: "dep-cf-1" });
  });

  it("fails a Vercel-era rollback clearly when Vercel is no longer configured", async () => {
    const { orchestrator, calls, finished } = setup({ rollbackTarget: { id: "dep-old", provider: "vercel", vercelDeploymentId: "dpl_old123", vercelOrigin: "x.vercel.app" } });
    await orchestrator.rollback(claims, 1, "dep-old", "idem-key-cf-0006");
    await finished();
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "FAILED", errorCode: "PROVIDER_UNAVAILABLE" });
  });

  it("migrates a live Vercel site by rebuilding its exact live revision and switching the hostname", async () => {
    const { orchestrator, calls, cloudflare, finished, route } = setup({ liveRoute: VERCEL_ROUTE });
    const state = await orchestrator.migrate("demo");
    expect(state).toMatchObject({ state: "running", deploymentId: "dep-cf-1" });
    await finished();
    expect(calls.find((c) => c.route === "migration/begin")?.payload).toMatchObject({ tenantAppId: "ta-1", slug: "demo", sourceSha: SHA });
    expect(cloudflare.buildFromRevision).toHaveBeenCalledWith(expect.objectContaining({ repoFullName: "Seltra-Cloud/seltra-x", sha: SHA, branch: "main" }));
    expect(route()).toMatchObject({ provider: "cloudflare", sha: SHA });
    // The Vercel route is kept as the rollback copy.
    expect(orchestrator.migrationStatus("demo")).toMatchObject({ state: "live" });
  });

  it("skips a site that is already served by Cloudflare", async () => {
    const { orchestrator, calls } = setup({ liveRoute: { v: 2, provider: "cloudflare", slug: "demo", tenantId: "t-1", appId: "ta-1", deploymentId: "dep-cf-0", site: KEY, entry: "a.js", sha: SHA, updatedAt: "x" } });
    expect(await orchestrator.migrate("demo")).toMatchObject({ state: "skipped" });
    expect(calls.some((c) => c.route === "migration/begin")).toBe(false);
  });

  it("refuses a configuration that could never serve a Cloudflare site", () => {
    const backend = { call: vi.fn() } as unknown as PublishBackend;
    expect(() => new PublishOrchestrator({ backend, publicApiUrl: "" })).toThrow();
    expect(() => new PublishOrchestrator({ backend, publicApiUrl: "", cloudflare: {} as CloudflareHosting })).toThrow(/routes/);
  });
});
