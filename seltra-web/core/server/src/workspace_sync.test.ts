import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSyncState, type WorkspaceSyncFile, type WorkspaceSyncHash } from "./workspace_sync.js";

const createSuccessfulSync = () => vi.fn(async (
  _changedFiles: WorkspaceSyncFile[],
  _manifest: WorkspaceSyncHash[],
  _scaffoldFiles: WorkspaceSyncHash[],
  _deletedPaths: string[],
) => ({ verified: true }));

describe("WorkspaceSyncState", () => {
  let root = "";
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = "";
  });

  it("rechecks the backend manifest for an explicit pre-completion sync even when files are unchanged", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "seltra-workspace-sync-"));
    const appsRoot = path.join(root, "apps");
    const scaffoldRoot = path.join(root, "scaffold");
    await mkdir(appsRoot);
    await mkdir(scaffoldRoot);
    await writeFile(path.join(appsRoot, "app.txt"), "same content");
    const state = new WorkspaceSyncState();
    const syncBackend = createSuccessfulSync();
    const input = { appsRoot, scaffoldRoot, isAllowed: () => true, syncBackend, onFailure: vi.fn() };

    await state.synchronize(input);
    const verified = await state.synchronize({ ...input, forceVerify: true });

    expect(syncBackend).toHaveBeenCalledTimes(2);
    expect(verified.verified).toBe(true);
  });

  it("coalesces overlapping sync requests and reports only one active sync", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "seltra-workspace-sync-"));
    const appsRoot = path.join(root, "apps");
    const scaffoldRoot = path.join(root, "scaffold");
    await mkdir(appsRoot);
    await mkdir(scaffoldRoot);
    await writeFile(path.join(appsRoot, "app.txt"), "same content");
    const state = new WorkspaceSyncState();
    const syncBackend = createSuccessfulSync();
    let releaseSync!: () => void;
    const syncGate = new Promise<void>((resolve) => { releaseSync = resolve; });
    const onStart = vi.fn();
    const onCoalesced = vi.fn();
    const input = {
      appsRoot,
      scaffoldRoot,
      syncFromExecution: () => syncGate,
      isAllowed: () => true,
      syncBackend,
      onFailure: vi.fn(),
      onStart,
      onCoalesced,
      forceVerify: true,
    };

    const first = state.synchronize(input);
    const second = state.synchronize(input);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onCoalesced).toHaveBeenCalledTimes(1);
    releaseSync();
    await Promise.all([first, second]);

    expect(syncBackend).toHaveBeenCalledTimes(1);
  });

  it("retries failed backend persistence without caching an unverified manifest", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "seltra-workspace-sync-"));
    const appsRoot = path.join(root, "apps");
    const scaffoldRoot = path.join(root, "scaffold");
    await mkdir(appsRoot);
    await mkdir(scaffoldRoot);
    await writeFile(path.join(appsRoot, "app.txt"), "same content");
    const state = new WorkspaceSyncState();
    const syncBackend = vi.fn(async (
      _changedFiles: WorkspaceSyncFile[],
      _manifest: WorkspaceSyncHash[],
      _scaffoldFiles: WorkspaceSyncHash[],
      _deletedPaths: string[],
    ) => ({ verified: true }))
      .mockRejectedValueOnce(Object.assign(new Error("temporary persistence failure"), { code: "backend_sync_failed" }))
      .mockResolvedValueOnce({ verified: true });
    const input = { appsRoot, scaffoldRoot, isAllowed: () => true, syncBackend, onFailure: vi.fn() };

    await expect(state.synchronize(input)).rejects.toMatchObject({ code: "backend_sync_failed" });
    const verified = await state.synchronize(input);

    expect(syncBackend).toHaveBeenCalledTimes(2);
    expect(verified.verified).toBe(true);
  });

  it("sends only changed non-scaffold files and tombstones scaffold reversions", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "seltra-workspace-sync-"));
    const appsRoot = path.join(root, "apps");
    const appRoot = path.join(appsRoot, "catalog");
    const scaffoldRoot = path.join(root, "scaffold");
    await mkdir(path.join(appRoot, "src"), { recursive: true });
    await mkdir(path.join(scaffoldRoot, "src"), { recursive: true });
    await writeFile(path.join(scaffoldRoot, "package.json"), '{"name":"template"}');
    await writeFile(path.join(appRoot, "package.json"), '{"name":"template"}');
    await writeFile(path.join(scaffoldRoot, "src", "App.tsx"), "template");
    await writeFile(path.join(appRoot, "src", "App.tsx"), "generated");
    const state = new WorkspaceSyncState();
    const syncBackend = vi.fn(async (
      _changedFiles: WorkspaceSyncFile[],
      _manifest: WorkspaceSyncHash[],
      _scaffoldFiles: WorkspaceSyncHash[],
      _deletedPaths: string[],
    ) => ({ verified: true }));
    const input = { appsRoot, scaffoldRoot, isAllowed: () => true, syncBackend, onFailure: vi.fn() };

    await state.synchronize(input);
    expect(syncBackend.mock.calls[0]?.[0]).toEqual([
      { path: "apps/catalog/src/App.tsx", content: "generated" },
    ]);
    expect(syncBackend.mock.calls[0]?.[2]).toContainEqual({
      path: "apps/catalog/package.json",
      sha256: expect.any(String),
    });

    await writeFile(path.join(appRoot, "src", "App.tsx"), "generated v2");
    await state.synchronize(input);
    expect(syncBackend.mock.calls[1]?.[0]).toEqual([
      { path: "apps/catalog/src/App.tsx", content: "generated v2" },
    ]);
    expect(syncBackend.mock.calls[1]?.[3]).toEqual([]);

    await writeFile(path.join(appRoot, "src", "App.tsx"), "template");
    await state.synchronize(input);
    expect(syncBackend.mock.calls[2]?.[0]).toEqual([]);
    expect(syncBackend.mock.calls[2]?.[3]).toEqual(["apps/catalog/src/App.tsx"]);
  });
});
