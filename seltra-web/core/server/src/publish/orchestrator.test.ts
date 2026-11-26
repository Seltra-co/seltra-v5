import { describe, expect, it, vi } from "vitest";
import { PublishOrchestrator, type PublishBackend } from "./orchestrator.js";
import type { VercelPublisher } from "./vercel.js";

const SHA = "a".repeat(40);
const claims = { sub: "user-1", coreWorkspaceKey: "abc123def456", storeSlug: "demo" };

function setup(overrides: { deploySha?: string; readyState?: string; routes?: boolean; hostServes?: boolean; services?: Record<string, unknown> } = {}) {
  const calls: Array<{ route: string; payload: Record<string, unknown> }> = [];
  const backend: PublishBackend = {
    call: vi.fn(async (route: string, payload: Record<string, unknown>) => {
      calls.push({ route, payload });
      if (route === "services-config") return overrides.services ?? {};
      if (route === "begin") return { deploymentId: "dep-1", reused: false, slug: "demo", lastEventSeq: 1 };
      if (route === "repository-info")
        return { tenantAppId: "ta-1", githubRepoId: "99", githubRepoFullName: "acme/seltra-x", githubRepoVisibility: "private", lastPushedSha: SHA, vercelProjectId: "prj_1" };
      return {};
    }) as PublishBackend["call"],
  };
  const deployment = { id: "dpl_1", url: "app-ta-1-abc.vercel.app", readyState: overrides.readyState ?? "READY", gitSource: { sha: overrides.deploySha ?? SHA } };
  const vercel = {
    ensureProject: vi.fn(async () => ({ id: "prj_1", name: "app-ta-1" })),
    setPublicEnvironment: vi.fn(async () => undefined),
    setPublicAccess: vi.fn(async () => undefined),
    findDeploymentBySeltraId: vi.fn(async () => undefined),
    createDeployment: vi.fn(async () => deployment),
    waitUntilReady: vi.fn(async () => deployment),
    getDeployment: vi.fn(async () => deployment),
  } as unknown as VercelPublisher;
  const fetcher = vi.fn(async () => new Response("<html>" + "x".repeat(300) + "</html>", { status: 200, headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
  const objects = new Map<string, Buffer>();
  const store = {
    put: vi.fn(async (key: string, data: Buffer) => { objects.set(key, data); }),
    get: vi.fn(async (key: string) => { const found = objects.get(key); if (!found) throw new Error("missing"); return found; }),
    delete: vi.fn(async (key: string) => { objects.delete(key); }),
  };
  // The public hostname answers with the deployment id of whatever route record currently exists.
  const hostFetcher = vi.fn(async (input: unknown) => {
    if (String(input).includes("vercel.app")) return fetcher(input as string);
    const route = objects.get("routes/demo.json");
    const headers: Record<string, string> = { "content-type": "text/html" };
    if (route && overrides.hostServes !== false) headers["x-seltra-deployment"] = (JSON.parse(route.toString()) as { deploymentId: string }).deploymentId;
    return new Response("<html/>", { status: 200, headers });
  }) as unknown as typeof fetch;
  const orchestrator = new PublishOrchestrator({ vercel, backend, publicApiUrl: "https://api.example.com/api/v5", fetcher: overrides.routes ? hostFetcher : fetcher, sleep: async () => undefined, log: () => undefined, hostVerifyTimeoutMs: 50, ...(overrides.routes ? { routes: { store, rootDomain: "seltra.co" } } : {}) });
  const finished = async () => { for (let i = 0; i < 50 && !calls.some((c) => c.route === "finish"); i += 1) await new Promise((r) => setTimeout(r, 5)); };
  return { orchestrator, calls, vercel, finished, store, objects, source: { saveNow: async () => [{ appId: 1, sha: SHA }] } };
}

describe("publish orchestrator", () => {
  it("deploys the saved sha, opens the deployment URL and finishes LIVE only after the health check", async () => {
    const { orchestrator, calls, vercel, finished, source } = setup();
    const started = await orchestrator.start(claims, 1, "idem-key-0001", source);
    expect(started).toEqual({ deploymentId: "dep-1", reused: false });
    await finished();
    const finish = calls.find((c) => c.route === "finish");
    expect(finish?.payload).toMatchObject({ deploymentId: "dep-1", outcome: "LIVE" });
    expect(vercel.setPublicAccess).toHaveBeenCalledWith("prj_1", true);
    const order = calls.map((c) => c.route);
    expect(order.indexOf("progress")).toBeLessThan(order.indexOf("finish"));
    const verified = calls.find((c) => c.route === "progress" && (c.payload.patch as { verifiedAt?: string } | undefined)?.verifiedAt);
    expect(verified).toBeTruthy();
    expect(order.indexOf("finish")).toBeGreaterThan(calls.indexOf(verified!));
  });

  it("fails the deployment when Vercel built a different revision", async () => {
    const { orchestrator, calls, finished, source } = setup({ deploySha: "b".repeat(40) });
    vi.mocked((orchestrator as unknown as { options: { vercel: VercelPublisher } }).options.vercel.createDeployment).mockResolvedValue({ id: "dpl_1", url: "app-ta-1-abc.vercel.app", readyState: "READY", gitSource: { sha: "b".repeat(40) } });
    await orchestrator.start(claims, 1, "idem-key-0002", source);
    await finished();
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "FAILED" });
  });

  it("does not start a second job for a retry of the same running deployment", async () => {
    const { orchestrator, vercel, finished, calls, source } = setup();
    await Promise.all([orchestrator.start(claims, 1, "idem-key-0003", source), orchestrator.start(claims, 1, "idem-key-0003", source)]);
    await finished();
    await new Promise((r) => setTimeout(r, 30));
    expect(vi.mocked(vercel.createDeployment)).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.route === "finish")).toHaveLength(1);
  });

  it("unpublish closes the deployment URL again", async () => {
    const { orchestrator, vercel, calls } = setup();
    await orchestrator.unpublish(claims, 1, "idem-key-0004");
    expect(vercel.setPublicAccess).toHaveBeenCalledWith("prj_1", false);
    expect(calls.map((c) => c.route)).toEqual(["unpublish/begin", "repository-info", "unpublish/finish"]);
  });
  it("hostname mode writes the route record, verifies the hostname, then finishes LIVE", async () => {
    const { orchestrator, calls, finished, store, objects, source } = setup({ routes: true });
    await orchestrator.start(claims, 1, "idem-key-0005", source);
    await finished();
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "LIVE" });
    const record = JSON.parse(objects.get("routes/demo.json")!.toString());
    expect(record).toMatchObject({ slug: "demo", deploymentId: "dep-1", origin: "app-ta-1-abc.vercel.app", sha: SHA });
    expect(store.put).toHaveBeenCalledWith("routes/demo.json", expect.any(Buffer), "application/json");
  });

  it("hostname mode puts the previous route back when the hostname never serves the new deployment", async () => {
    const { orchestrator, calls, finished, objects, source } = setup({ routes: true, hostServes: false });
    const prior = { slug: "demo", tenantId: "t", appId: "a", origin: "old.vercel.app", deploymentId: "dep-old", vercelDeploymentId: "dpl_old", sha: "c".repeat(40), updatedAt: "2026-01-01T00:00:00.000Z" };
    objects.set("routes/demo.json", Buffer.from(JSON.stringify(prior)));
    await orchestrator.start(claims, 1, "idem-key-0006", source);
    await finished();
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "FAILED", errorCode: "HOSTNAME_VERIFY_FAILED" });
    expect(JSON.parse(objects.get("routes/demo.json")!.toString()).deploymentId).toBe("dep-old");
  });

  it("hostname-mode unpublish deletes the route and proves the hostname no longer serves it", async () => {
    const { orchestrator, calls, objects } = setup({ routes: true });
    objects.set("routes/demo.json", Buffer.from(JSON.stringify({ deploymentId: "dep-1" })));
    vi.mocked((orchestrator as unknown as { options: { backend: PublishBackend } }).options.backend.call).mockImplementation((async (route: string) => {
      calls.push({ route, payload: {} });
      if (route === "unpublish/begin") return { slug: "demo" };
      if (route === "repository-info") return { tenantAppId: "ta-1", vercelProjectId: "prj_1" };
      return {};
    }) as PublishBackend["call"]);
    await orchestrator.unpublish(claims, 1, "idem-key-0007");
    expect(objects.has("routes/demo.json")).toBe(false);
    expect(calls.map((c) => c.route)).toContain("unpublish/finish");
  });

  it("refuses to deploy an app whose declared project services are not ready", async () => {
    const { orchestrator, calls, vercel, finished, source } = setup({ services: { required: true, ready: false, errorCode: "PROJECT_DATA_NOT_CONFIGURED", message: "Project data service is not configured on this environment." } });
    await orchestrator.start(claims, 1, "idem-key-0002", source);
    await finished();
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "FAILED", errorCode: "PROJECT_SERVICES_NOT_READY" });
    expect(vercel.createDeployment).not.toHaveBeenCalled();
    expect(vercel.ensureProject).not.toHaveBeenCalled();
  });

  it("passes only the public project-service variables to the build when services are ready", async () => {
    const env = { VITE_SELTRA_SERVICES_URL: "https://api.example.com/api/v5/app-services/v1", VITE_SELTRA_APP_ID: "ta-1-app-id", VITE_SELTRA_APP_KEY: "pk_" + "a".repeat(32) };
    const { orchestrator, vercel, finished, source, calls } = setup({ services: { required: true, ready: true, env } });
    await orchestrator.start(claims, 1, "idem-key-0003", source);
    await finished();
    expect(calls.find((c) => c.route === "finish")?.payload).toMatchObject({ outcome: "LIVE" });
    expect(vercel.setPublicEnvironment).toHaveBeenCalledWith("prj_1", { apiUrl: "https://api.example.com/api/v5", storeSlug: "demo" }, env);
  });

  it("does not add any service variables for a static app", async () => {
    const { orchestrator, vercel, finished, source } = setup({ services: { required: false, ready: true, env: { VITE_SELTRA_APP_KEY: "pk_" + "a".repeat(32) } } });
    await orchestrator.start(claims, 1, "idem-key-0004", source);
    await finished();
    expect(vercel.setPublicEnvironment).toHaveBeenCalledWith("prj_1", expect.anything(), {});
  });
});
