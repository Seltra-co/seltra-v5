import { describe, expect, it, vi } from "vitest";
import { PublishFailure, PublishOrchestrator, type PublishBackend, type RouteRecord } from "./orchestrator.js";
import type { VercelPublisher } from "./vercel.js";

const claims = { sub: "user_1", coreWorkspaceKey: "0123456789ab", storeSlug: "old-name" };
const record = (slug: string, deploymentId = "dep_live"): RouteRecord => ({ slug, tenantId: "t1", appId: "a1", origin: "app.vercel.app", deploymentId, vercelDeploymentId: "dpl_1", sha: "a".repeat(40), updatedAt: "2026-01-01T00:00:00.000Z" });

function setup(opts: { live?: boolean; unchanged?: boolean; finishFails?: boolean; hostServes?: boolean; existing?: Record<string, RouteRecord> } = {}) {
  const files = new Map<string, Buffer>();
  for (const [slug, r] of Object.entries(opts.existing ?? { "old-name": record("old-name") })) files.set(`routes/${slug}.json`, Buffer.from(JSON.stringify(r)));
  files.set("routes/old-name.prev.json", Buffer.from(JSON.stringify(record("old-name", "dep_prev"))));
  const store = {
    put: vi.fn(async (key: string, data: Buffer) => { files.set(key, data); }),
    get: vi.fn(async (key: string) => { const v = files.get(key); if (!v) throw new Error("missing"); return v; }),
    delete: vi.fn(async (key: string) => { files.delete(key); }),
  };
  const calls: string[] = [];
  const backend = {
    call: vi.fn(async (route: string) => {
      calls.push(route);
      if (route === "rename/begin") return { slug: "old-name", live: opts.live ?? true, unchanged: opts.unchanged ?? false };
      if (route === "rename/finish" && opts.finishFails) throw Object.assign(new Error("backend down"), { status: 503, code: "BACKEND_DOWN" });
      return {};
    }),
  };
  const fetcher = vi.fn(async (url: string | URL) => {
    const host = String(url);
    const slug = /https:\/\/([^.]+)\./.exec(host)?.[1] ?? "";
    const r = files.get(`routes/${slug}.json`);
    const serves = opts.hostServes ?? true;
    return new Response("ok", { status: serves && r ? 200 : 404, headers: serves && r ? { "x-seltra-deployment": (JSON.parse(r.toString()) as RouteRecord).deploymentId } : {} });
  }) as unknown as typeof fetch;
  const orchestrator = new PublishOrchestrator({
    routes: { store, rootDomain: "seltra.co" }, vercel: {} as VercelPublisher, backend: backend as unknown as PublishBackend, publicApiUrl: "https://api.example.test/api/v5",
    fetcher, sleep: async () => undefined, hostVerifyTimeoutMs: 20, log: () => undefined,
  });
  return { orchestrator, files, store, calls };
}

describe("PublishOrchestrator.rename (a live site keeps serving through an address change)", () => {
  it("binds the new hostname to the same deployment, records it, then retires the old route and keeps the rollback copy", async () => {
    const { orchestrator, files, calls } = setup();
    const result = await orchestrator.rename(claims, 1, "new-name");
    expect(result).toEqual({ slug: "new-name", previousSlug: "old-name" });
    expect(calls).toEqual(["rename/begin", "rename/finish"]);
    const moved = JSON.parse(files.get("routes/new-name.json")!.toString()) as RouteRecord;
    expect(moved).toMatchObject({ slug: "new-name", deploymentId: "dep_live", origin: "app.vercel.app" });
    expect(JSON.parse(files.get("routes/new-name.prev.json")!.toString())).toMatchObject({ slug: "new-name", deploymentId: "dep_prev" });
    expect(files.has("routes/old-name.json")).toBe(false);
    expect(files.has("routes/old-name.prev.json")).toBe(false);
  });

  it("never takes the old address down before the new one has proven itself, and rolls back if it does not", async () => {
    const { orchestrator, files, calls } = setup({ hostServes: false });
    await expect(orchestrator.rename(claims, 1, "new-name")).rejects.toMatchObject({ code: "HOSTNAME_VERIFY_FAILED" });
    expect(calls).toEqual(["rename/begin"]); // the Backend was never told the address changed
    expect(files.has("routes/old-name.json")).toBe(true); // the live address is untouched
    expect(files.has("routes/new-name.json")).toBe(false); // the half-made route is removed
    expect(files.has("routes/new-name.prev.json")).toBe(false);
  });

  it("removes the new route and keeps the old one if the Backend cannot record the change", async () => {
    const { orchestrator, files } = setup({ finishFails: true });
    await expect(orchestrator.rename(claims, 1, "new-name")).rejects.toMatchObject({ code: "BACKEND_DOWN" });
    expect(files.has("routes/old-name.json")).toBe(true);
    expect(files.has("routes/new-name.json")).toBe(false);
  });

  it("refuses an address that already has a route, without writing anything", async () => {
    const { orchestrator, store } = setup({ existing: { "old-name": record("old-name"), "new-name": record("new-name", "other") } });
    await expect(orchestrator.rename(claims, 1, "new-name")).rejects.toBeInstanceOf(PublishFailure);
    expect(store.put).not.toHaveBeenCalled();
  });

  it("only updates the Backend for an app that is not live (no route to move)", async () => {
    const { orchestrator, store, calls } = setup({ live: false });
    expect(await orchestrator.rename(claims, 1, "new-name")).toEqual({ slug: "new-name", previousSlug: "old-name" });
    expect(calls).toEqual(["rename/begin", "rename/finish"]);
    expect(store.put).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  });

  it("does nothing when the address is unchanged", async () => {
    const { orchestrator, calls, store } = setup({ unchanged: true });
    expect(await orchestrator.rename(claims, 1, "old-name")).toEqual({ slug: "old-name", previousSlug: "old-name" });
    expect(calls).toEqual(["rename/begin"]);
    expect(store.put).not.toHaveBeenCalled();
  });
});
