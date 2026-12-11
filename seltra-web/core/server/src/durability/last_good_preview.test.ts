import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { SiteArtifact, SiteStore } from "../publish/site_build.js";
import { LastGoodPreviews, lastGoodLabel, parseLastGoodLabel, previewArtifactKey, resolvePreviewFile } from "./last_good_preview.js";

const WS = "abcdef012345";
const SHA1 = "1".repeat(40);
const SHA2 = "2".repeat(40);
const SHA3 = "3".repeat(40);

function memoryStore() {
  const objects = new Map<string, Buffer>();
  const store: SiteStore = {
    presign: (_method, key) => `https://r2.test/${key}`,
    head: async (key) => (objects.has(key) ? { size: objects.get(key)!.length } : null),
    put: async (key, data) => { objects.set(key, data); },
    get: async (key) => { const value = objects.get(key); if (!value) throw new Error("NoSuchKey"); return value; },
    list: async (prefix) => [...objects.keys()].filter((key) => key.startsWith(prefix)),
    delete: async (key) => { objects.delete(key); },
  };
  return { store, objects };
}

/** A fake build that writes what buildSite would: files, then a manifest. */
function fakeBuild(objects: Map<string, Buffer>, html = "<script type=module src=/assets/app.js></script>") {
  return vi.fn(async ({ artifactKey, sha }: { artifactKey: string; sha: string }): Promise<SiteArtifact> => {
    const files: Record<string, { size: number; sha256: string; type: string }> = {};
    for (const [path, body, type] of [["index.html", html, "text/html"], ["assets/app.js", `console.log("${sha}")`, "text/javascript"]] as const) {
      const data = Buffer.from(body);
      objects.set(`${artifactKey}/files/${path}`, data);
      files[path] = { size: data.length, sha256: createHash("sha256").update(data).digest("hex"), type };
    }
    objects.set(`${artifactKey}/manifest.json`, Buffer.from(JSON.stringify({ version: 1, artifactKey, sourceSha: sha, createdAt: "", entry: "assets/app.js", bytes: 1, files })));
    return { key: artifactKey, checksum: "c", files: 2, bytes: 1, entry: "assets/app.js", timings: {} };
  });
}

const capture = (previews: LastGoodPreviews, sha: string) =>
  previews.capture({ workspaceKey: WS, appId: 7, appDir: "/workspace/apps/shop", sha, env: {} });

describe("last-good preview", () => {
  it("builds the saved revision into its own R2 partition and serves it without a sandbox", async () => {
    const { store, objects } = memoryStore();
    const build = fakeBuild(objects);
    const previews = new LastGoodPreviews({ store, build, log: () => undefined });
    const pointer = await capture(previews, SHA1);
    expect(pointer?.artifactKey).toBe(`previews/${WS}-app7/${SHA1}`);
    expect([...objects.keys()].every((key) => key.startsWith("previews/"))).toBe(true);
    const page = await previews.file(WS, 7, "/");
    expect(page?.type).toBe("text/html");
    expect(page?.immutable).toBe(false);
    expect((await previews.file(WS, 7, "/assets/app.js"))?.immutable).toBe(true);
    // A client-side route refreshes to the app shell; a missing asset is a real 404.
    expect((await previews.file(WS, 7, "/products/42"))?.type).toBe("text/html");
    expect(await previews.file(WS, 7, "/assets/missing.js")).toBeUndefined();
  });

  it("keeps the previous good version when a new build fails", async () => {
    const { store, objects } = memoryStore();
    const good = fakeBuild(objects);
    const build = vi.fn(async (input: Parameters<typeof good>[0]) => {
      if (input.sha === SHA2) throw Object.assign(new Error("The application did not build."), { code: "BUILD_FAILED" });
      return good(input);
    });
    const log = vi.fn();
    const previews = new LastGoodPreviews({ store, build, log, now: (() => { let t = 0; return () => (t += 60_000); })() });
    await capture(previews, SHA1);
    await expect(capture(previews, SHA2)).resolves.toBeUndefined();
    expect((await previews.pointer(WS, 7))?.sourceSha).toBe(SHA1);
    expect((await previews.file(WS, 7, "/assets/app.js"))?.sourceSha).toBe(SHA1);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: "last_good_preview_failed", code: "BUILD_FAILED" }));
  });

  it("builds a revision once, however many saves ask for it", async () => {
    const { store, objects } = memoryStore();
    const build = fakeBuild(objects);
    const previews = new LastGoodPreviews({ store, build, log: () => undefined });
    await Promise.all([capture(previews, SHA1), capture(previews, SHA1), capture(previews, SHA1)]);
    await capture(previews, SHA1);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("keeps the current and the previous build, and removes older ones", async () => {
    const { store, objects } = memoryStore();
    const previews = new LastGoodPreviews({ store, build: fakeBuild(objects), log: () => undefined });
    await capture(previews, SHA1);
    await capture(previews, SHA2);
    await capture(previews, SHA3);
    const artifacts = new Set([...objects.keys()].filter((key) => !key.endsWith("latest.json")).map((key) => key.split("/").slice(0, 3).join("/")));
    expect(artifacts).toEqual(new Set([previewArtifactKey(WS, 7, SHA3), previewArtifactKey(WS, 7, SHA2)]));
  });

  it("serves nothing for an app that was never saved", async () => {
    const { store } = memoryStore();
    const previews = new LastGoodPreviews({ store, build: vi.fn(), log: () => undefined });
    expect(await previews.current(WS, 7)).toBeUndefined();
    expect(await previews.file(WS, 7, "/")).toBeUndefined();
  });

  it("refuses a pointer that points outside its own partition", async () => {
    const { store, objects } = memoryStore();
    objects.set(`previews/${WS}-app7/latest.json`, Buffer.from(JSON.stringify({ version: 1, artifactKey: `previews/${"f".repeat(12)}-app7/${SHA1}`, sourceSha: SHA1, createdAt: "" })));
    const previews = new LastGoodPreviews({ store, build: vi.fn(), log: () => undefined });
    expect(await previews.pointer(WS, 7)).toBeUndefined();
  });
});

describe("labels and paths", () => {
  it("round-trips the last-good host label and rejects live-preview labels", () => {
    expect(parseLastGoodLabel(lastGoodLabel(WS, 7))).toEqual({ workspaceKey: WS, appId: 7 });
    expect(parseLastGoodLabel(`ws-${WS}-app-7`)).toBeUndefined();
    expect(parseLastGoodLabel(`ws-${WS}-app-0-lg`)).toBeUndefined();
  });

  it("never resolves a path outside the artifact", () => {
    const manifest = { files: { "index.html": { size: 1, sha256: "", type: "text/html" } } };
    expect(resolvePreviewFile(manifest, "/../secrets.txt")).toBeUndefined();
    expect(resolvePreviewFile(manifest, "/%2e%2e/x.js")).toBeUndefined();
    expect(resolvePreviewFile(manifest, "/%E0%A4%A")).toBeUndefined();
    expect(resolvePreviewFile(manifest, "/")).toBe("index.html");
  });
});
