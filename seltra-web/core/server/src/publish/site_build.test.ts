import { describe, expect, it } from "vitest";
import { artifactKeyFor, buildSite, contentTypeFor, mainModule, manifestChecksum, pruneSites, publicBuildEnv, readSiteManifest, referencedFiles, SiteBuildError, type SiteStore, type SiteWorkspace } from "./site_build.js";

const SHA = "b".repeat(40);
const TREE = "d".repeat(40);
const KEY = "sites/app-1/dep_123456";
const INDEX = '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-abc.js"></script><link rel="stylesheet" href="/assets/index-abc.css"><link rel="icon" href="https://cdn.example.com/x.png"></head><body><div id="root"></div></body></html>';

function fakeStore() {
  const objects = new Map<string, Buffer>();
  const store: SiteStore & { objects: Map<string, Buffer> } = {
    objects,
    presign: (method, key) => `https://r2.example/${key}?X-Amz-Signature=secret-${method}`,
    head: async (key) => (objects.has(key) ? { size: objects.get(key)!.length } : null),
    put: async (key, data) => { objects.set(key, data); },
    get: async (key) => { const value = objects.get(key); if (!value) throw Object.assign(new Error("missing"), { code: "R2_OBJECT_NOT_FOUND" }); return value; },
    list: async (prefix) => [...objects.keys()].filter((key) => key.startsWith(prefix)),
    delete: async (key) => { objects.delete(key); },
  };
  return store;
}

type Files = Record<string, string>;

function fakeWorkspace(options: { head?: string; dirty?: string; buildFailsOnce?: boolean; buildFails?: boolean; files?: Files; index?: string; dropUpload?: string; noDeps?: boolean } = {}) {
  const files: Files = options.files ?? { "index.html": options.index ?? INDEX, "assets/index-abc.js": "console.log(1)", "assets/index-abc.css": "body{}", "favicon.ico": "ico" };
  const calls: string[][] = [];
  let builds = 0;
  let installs = 0;
  let job: { items: Array<{ path: string; url: string; type: string }> } | undefined;
  let store: ReturnType<typeof fakeStore> | undefined;
  const workspace: SiteWorkspace & { calls: string[][]; attach(s: ReturnType<typeof fakeStore>): void; installs(): number } = {
    calls,
    attach: (value) => { store = value; },
    installs: () => installs,
    run: async (argv) => {
      calls.push(argv);
      const ok = (stdout = "") => ({ exitCode: 0, stdout, stderr: "" });
      // The saved commit's tree, and the working tree as the save would snapshot it (differs when edited/elsewhere).
      if (argv[0] === "git" && argv[1] === "rev-parse") return ok(`${TREE}\n`);
      if (argv[0] === "sh" && argv[2]?.includes("write-tree")) return ok(`${options.head || options.dirty ? "e".repeat(40) : TREE}\n`);
      if (argv[0] === "test") return { exitCode: options.noDeps ? 1 : 0, stdout: "", stderr: "" };
      if (argv[0] === "sh") { installs += 1; return ok("installed"); }
      if (argv[0] === "env") {
        builds += 1;
        if (options.buildFails || (options.buildFailsOnce && builds === 1)) return { exitCode: 1, stdout: "error TS2304: Cannot find name 'x'. token=ghp_abcdefghijklmnopqrstuvwxyz123456", stderr: "" };
        return ok("built");
      }
      if (argv[0] === "node" && argv[3]?.endsWith("/dist")) return ok(String(Object.keys(files).length));
      if (argv[0] === "node" && argv[3]?.endsWith("/upload.json")) {
        for (const item of job!.items) if (item.path !== options.dropUpload) store!.objects.set(new URL(item.url).pathname.slice(1), Buffer.from(files[item.path]));
        return ok(JSON.stringify({ uploaded: job!.items.length, failed: [] }));
      }
      if (argv[0] === "rm") return ok();
      throw new Error(`unexpected ${argv.join(" ")}`);
    },
    writeFiles: async (written) => { job = JSON.parse(Buffer.from(written[0].base64, "base64").toString("utf8")); },
    readFiles: async (paths) => paths.map((path) => {
      if (path.endsWith("/manifest.json")) {
        const rows = Object.entries(files).map(([p, body]) => ({ p, s: Buffer.byteLength(body), h: "c".repeat(64) }));
        return { path, base64: Buffer.from(JSON.stringify(rows)).toString("base64") };
      }
      if (path.endsWith("/dist/index.html")) return { path, base64: Buffer.from(files["index.html"] ?? "").toString("base64") };
      throw new Error(`unexpected read ${path}`);
    }),
  };
  return workspace;
}

async function run(workspace: ReturnType<typeof fakeWorkspace>, store = fakeStore(), env: Record<string, string> = { VITE_SELTRA_API_URL: "https://api.seltra.co", VITE_SELTRA_STORE_SLUG: "demo" }) {
  workspace.attach(store);
  const artifact = await buildSite({ workspace, store, appDir: "/workspace/apps/demo", deploymentId: "dep_123456", artifactKey: KEY, sourceSha: SHA, env });
  return { artifact, store };
}

describe("buildSite", () => {
  it("builds the saved revision, uploads it, verifies every object and writes the manifest last", async () => {
    const workspace = fakeWorkspace();
    const { artifact, store } = await run(workspace);
    expect(artifact).toMatchObject({ key: KEY, files: 4, entry: "assets/index-abc.js" });
    expect(artifact.checksum).toMatch(/^[a-f0-9]{64}$/);
    const manifest = await readSiteManifest(store, KEY);
    expect(manifest?.sourceSha).toBe(SHA);
    expect(manifest?.files["assets/index-abc.js"].type).toBe("text/javascript; charset=utf-8");
    expect(store.objects.get(`${KEY}/files/index.html`)?.toString()).toBe(INDEX);
    // The build is pinned to a private stage directory with only the approved public variables, and it is removed.
    const build = workspace.calls.find((argv) => argv[0] === "env")!;
    expect(build).toEqual(["env", "SWC_NATIVE_BINDING_CACHE=/workspace/.swc-cache", "SWC_NATIVE_BINDING_CACHE_SKIP_SECURITY_CHECK=1", "VITE_SELTRA_API_URL=https://api.seltra.co", "VITE_SELTRA_STORE_SLUG=demo", "npm", "run", "build", "--", "--outDir", "/workspace/.seltra-publish/dep_123456/dist", "--emptyOutDir"]);
    expect(workspace.calls.at(-1)).toEqual(["rm", "-rf", "/workspace/.seltra-publish/dep_123456"]);
    expect(workspace.installs()).toBe(0);
  });

  it("refuses a workspace that is not exactly at the saved revision", async () => {
    await expect(run(fakeWorkspace({ head: "c".repeat(40) }))).rejects.toMatchObject({ code: "SHA_MISMATCH" });
    await expect(run(fakeWorkspace({ dirty: " M src/App.tsx" }))).rejects.toMatchObject({ code: "SHA_MISMATCH" });
  });

  it("installs once and retries when a warm workspace is missing a new dependency", async () => {
    const workspace = fakeWorkspace({ buildFailsOnce: true });
    await run(workspace);
    expect(workspace.installs()).toBe(1);
  });

  it("installs first when the app has no dependencies yet", async () => {
    const workspace = fakeWorkspace({ noDeps: true });
    await run(workspace);
    expect(workspace.installs()).toBe(1);
  });

  it("reports a failed build with a redacted log tail and still cleans up", async () => {
    const workspace = fakeWorkspace({ buildFails: true });
    const error = await run(workspace).catch((e) => e as SiteBuildError);
    expect(error).toBeInstanceOf(SiteBuildError);
    expect((error as SiteBuildError).code).toBe("BUILD_FAILED");
    expect((error as SiteBuildError).buildLogTail).toContain("TS2304");
    expect((error as SiteBuildError).buildLogTail).not.toContain("ghp_");
    expect(workspace.calls.at(-1)?.[0]).toBe("rm");
  });

  it("rejects output whose index.html references files that were not built", async () => {
    const index = INDEX.replace("index-abc.css", "missing.css");
    await expect(run(fakeWorkspace({ index }))).rejects.toMatchObject({ code: "BUILD_OUTPUT_INVALID" });
  });

  it("rejects output with no application script", async () => {
    await expect(run(fakeWorkspace({ files: { "index.html": "<html><body>hi</body></html>" } }))).rejects.toMatchObject({ code: "BUILD_OUTPUT_INVALID" });
  });

  it("never writes a manifest when an upload did not land", async () => {
    const workspace = fakeWorkspace({ dropUpload: "favicon.ico" });
    const store = fakeStore();
    await expect(run(workspace, store)).rejects.toMatchObject({ code: "ARTIFACT_UPLOAD_FAILED" });
    expect(store.objects.has(`${KEY}/manifest.json`)).toBe(false);
  });

  it("only bakes approved public variables into a build", async () => {
    await expect(run(fakeWorkspace(), fakeStore(), { DATABASE_URL: "postgres://secret" })).rejects.toMatchObject({ code: "BUILD_ENV_FORBIDDEN" });
    await expect(run(fakeWorkspace(), fakeStore(), { VITE_SELTRA_API_URL: "https://x\ninjected" })).rejects.toMatchObject({ code: "BUILD_ENV_FORBIDDEN" });
  });

  it("refuses paths outside the sandbox apps folder", async () => {
    const workspace = fakeWorkspace();
    const store = fakeStore();
    workspace.attach(store);
    await expect(buildSite({ workspace, store, appDir: "/etc", deploymentId: "dep_123456", artifactKey: KEY, sourceSha: SHA, env: {} })).rejects.toMatchObject({ code: "APP_PATH_INVALID" });
  });
});

describe("helpers", () => {
  it("parses the entry module and local references, ignoring external ones", () => {
    expect(mainModule(INDEX)).toBe("assets/index-abc.js");
    expect(referencedFiles(INDEX).sort()).toEqual(["assets/index-abc.css", "assets/index-abc.js"]);
  });

  it("maps content types by extension", () => {
    expect(contentTypeFor("a/b.woff2")).toBe("font/woff2");
    expect(contentTypeFor("index.html")).toContain("text/html");
    expect(contentTypeFor("blob.unknown")).toBe("application/octet-stream");
  });

  it("derives a stable artifact key and a stable checksum", () => {
    expect(artifactKeyFor("3f2a-uuid", "cmabc123")).toBe("sites/3f2a-uuid/cmabc123");
    const files = { "b.js": { size: 1, sha256: "a".repeat(64), type: "x" }, "a.js": { size: 2, sha256: "b".repeat(64), type: "x" } };
    expect(manifestChecksum(files)).toBe(manifestChecksum({ "a.js": files["a.js"], "b.js": files["b.js"] }));
  });

  it("builds public variables only for a public https API and checks service values", () => {
    expect(publicBuildEnv("http://localhost:3001", "demo")).toEqual({});
    expect(publicBuildEnv("https://api.seltra.co", "demo", { VITE_SELTRA_APP_KEY: "pk_" + "a".repeat(24) })).toMatchObject({ VITE_SELTRA_STORE_SLUG: "demo" });
    expect(() => publicBuildEnv("https://api.seltra.co", "demo", { VITE_SELTRA_APP_KEY: "sk_live_secret" })).toThrow(SiteBuildError);
  });
});

describe("pruneSites", () => {
  it("keeps the live and recent artifacts and deletes the rest of this app only", async () => {
    const store = fakeStore();
    for (const key of ["sites/app-1/keep_live1/files/index.html", "sites/app-1/keep_live1/manifest.json", "sites/app-1/old_dep01/files/index.html", "sites/app-1/old_dep01/manifest.json", "sites/app-2/other_01/manifest.json"])
      store.objects.set(key, Buffer.from("x"));
    const result = await pruneSites(store, "app-1", ["sites/app-1/keep_live1"]);
    expect(result.deleted).toBe(2);
    expect([...store.objects.keys()].sort()).toEqual(["sites/app-1/keep_live1/files/index.html", "sites/app-1/keep_live1/manifest.json", "sites/app-2/other_01/manifest.json"]);
  });

  it("does nothing without a kept artifact (never wipes an app by mistake)", async () => {
    const store = fakeStore();
    store.objects.set("sites/app-1/old_dep01/manifest.json", Buffer.from("x"));
    expect((await pruneSites(store, "app-1", [])).deleted).toBe(0);
    expect(store.objects.size).toBe(1);
  });
});
