import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { R2Store } from "./r2.js";
import { restoreSnapshot, saveSnapshot, type SnapshotBackend } from "./snapshot.js";
import type { ExecResult } from "./sandbox_git.js";

const SHA = "a".repeat(40);
const KEY = "0123456789ab";
const DIGEST = createHash("sha256").update("bundle-bytes").digest("hex");

class FakeBucket {
  objects = new Map<string, Buffer>();
  puts: string[] = [];
  fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const key = decodeURIComponent(url.pathname.split("/").slice(2).join("/"));
    const method = init?.method ?? "GET";
    if (method === "PUT") {
      this.puts.push(key);
      this.objects.set(key, Buffer.from(await (init!.body as Blob).arrayBuffer()));
      return new Response(null, { status: 200 });
    }
    const body = this.objects.get(key);
    if (!body) return new Response(null, { status: 404 });
    if (method === "HEAD") return new Response(null, { status: 200, headers: { "content-length": String(body.length) } });
    return new Response(new Uint8Array(body), { status: 200 });
  };
}

function store(bucket: FakeBucket) {
  return new R2Store(
    { endpoint: "https://acct.r2.cloudflarestorage.com", accessKeyId: "AKID", secretAccessKey: "SECRET", bucket: "workspaces" },
    bucket.fetcher,
    () => new Date("2026-11-23T12:00:00Z"),
  );
}

class FakeJournal implements SnapshotBackend {
  ops = new Map<string, { status: string; extra: Record<string, unknown> }>();
  calls: string[] = [];
  async begin(input: { operationId: string }) {
    const existing = this.ops.get(input.operationId);
    this.calls.push("begin");
    if (existing?.status === "SAFE_TO_DESTROY") return { status: existing.status, idempotent: true };
    this.ops.set(input.operationId, { status: "PERSISTING", extra: existing?.extra ?? {} });
    return { status: "PERSISTING", idempotent: Boolean(existing) };
  }
  async transition(input: { operationId: string; status: string } & Record<string, unknown>) {
    this.calls.push(input.status);
    const op = this.ops.get(input.operationId)!;
    op.status = input.status;
    op.extra = { ...op.extra, ...input };
    return {};
  }
  async latest() {
    const done = [...this.ops.entries()].find(([, op]) => op.status === "SAFE_TO_DESTROY");
    if (!done) return { status: "NONE" };
    const e = done[1].extra as Record<string, string>;
    return { status: "SAFE_TO_DESTROY", operationId: done[0], snapshotVersion: e.snapshotVersion, manifestKey: e.manifestKey, bundleKey: e.bundleKey, bundleSha256: e.bundleSha256, githubRevisions: e.githubRevisions as never };
  }
}

type Behaviour = { files?: string[]; digest?: string; bytes?: number; uploadExit?: number; bucket: FakeBucket };

/** A sandbox that understands just the commands the snapshot code runs. */
function sandbox(b: Behaviour) {
  const log: string[][] = [];
  const run = async (argv: string[]): Promise<ExecResult> => {
    log.push(argv);
    const script = argv[2] ?? "";
    if (argv[0] === "rm") return { exitCode: 0, stdout: "", stderr: "" };
    if (script.startsWith("git ls-files -co")) return { exitCode: 0, stdout: (b.files ?? ["package.json", "src/App.tsx"]).join("\n"), stderr: "" };
    if (script.includes("gzip -n")) return { exitCode: 0, stdout: `${b.digest ?? DIGEST}\n${b.bytes ?? 12}\n`, stderr: "" };
    if (script.includes("curl") && script.includes("-X PUT")) {
      if (b.uploadExit) return { exitCode: b.uploadExit, stdout: "", stderr: "curl failed" };
      const url = new URL(argv[5]);
      const key = decodeURIComponent(url.pathname.split("/").slice(2).join("/"));
      b.bucket.objects.set(key, Buffer.alloc(b.bytes ?? 12, 1));
      b.bucket.puts.push(key);
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (script.includes("curl") && script.includes("-o")) return { exitCode: 0, stdout: "", stderr: "" };
    if (script.includes("sha256sum")) return { exitCode: 0, stdout: `${b.digest ?? DIGEST}\n`, stderr: "" };
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  return { run, log };
}

const input = { userId: "u1", workspaceKey: KEY, appId: 1, appDir: "/workspace/apps/counter", appName: "Counter", sha: SHA };

describe("R2Store", () => {
  it("presigns a PUT that carries the signature in the query and never the secret", () => {
    const url = store(new FakeBucket()).presign("PUT", "workspaces/a/b.tgz", 600);
    expect(url).toContain("https://acct.r2.cloudflarestorage.com/workspaces/workspaces/a/b.tgz?");
    expect(url).toContain("X-Amz-Signature=");
    expect(url).toContain("X-Amz-Expires=600");
    expect(url).not.toContain("SECRET");
  });
  it("reads its configuration from env and reports what is missing", () => {
    expect("missing" in (R2Store.fromEnv({}) as object)).toBe(true);
    const ok = R2Store.fromEnv({ R2_ACCOUNT_ID: "acct", R2_ACCESS_KEY_ID: "a", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET_NAME: "workspaces" });
    expect(ok instanceof R2Store).toBe(true);
  });
});

describe("saveSnapshot", () => {
  it("advances the journal in order and only ends SAFE_TO_DESTROY after R2 is verified", async () => {
    const bucket = new FakeBucket();
    const journal = new FakeJournal();
    const sb = sandbox({ bucket });
    const result = await saveSnapshot({ store: store(bucket), backend: journal, runFor: () => sb.run, log: () => undefined }, input);
    expect(result).toBe("durable");
    expect(journal.calls).toEqual(["begin", "SOURCE_VERIFIED", "SNAPSHOT_VERIFIED", "SAFE_TO_DESTROY"]);
    const keys = [...bucket.objects.keys()];
    expect(keys.some((k) => k.startsWith(`workspaces/${KEY}/snapshots/aaaaaaaaaaaa-`) && k.endsWith(".tgz"))).toBe(true);
    expect(keys).toContain(`workspaces/${KEY}/snapshots/aaaaaaaaaaaa.json`);
  });

  it("is idempotent: a repeat of a durable save point does nothing", async () => {
    const bucket = new FakeBucket();
    const journal = new FakeJournal();
    const sb = sandbox({ bucket });
    const deps = { store: store(bucket), backend: journal, runFor: () => sb.run, log: () => undefined };
    await saveSnapshot(deps, input);
    const before = bucket.puts.length;
    expect(await saveSnapshot(deps, input)).toBe("already_durable");
    expect(bucket.puts.length).toBe(before);
  });

  it("an interrupted write (upload fails) is never durable, is recorded DEGRADED, and a retry completes it", async () => {
    const bucket = new FakeBucket();
    const journal = new FakeJournal();
    const broken = sandbox({ bucket, uploadExit: 22 });
    await expect(saveSnapshot({ store: store(bucket), backend: journal, runFor: () => broken.run, log: () => undefined }, input)).rejects.toMatchObject({ code: "R2_UPLOAD_FAILED" });
    expect(journal.ops.get(`snap-${SHA.slice(0, 12)}`)!.status).toBe("DEGRADED");
    expect((await journal.latest()).status).toBe("NONE"); // a restore never sees the unfinished save
    const healthy = sandbox({ bucket });
    expect(await saveSnapshot({ store: store(bucket), backend: journal, runFor: () => healthy.run, log: () => undefined }, input)).toBe("durable");
    expect((await journal.latest()).status).toBe("SAFE_TO_DESTROY");
  });

  it("refuses to save a secret-looking file and records the failure", async () => {
    const bucket = new FakeBucket();
    const journal = new FakeJournal();
    const sb = sandbox({ bucket, files: ["src/App.tsx", ".env.local"] });
    await expect(saveSnapshot({ store: store(bucket), backend: journal, runFor: () => sb.run, log: () => undefined }, input)).rejects.toMatchObject({ code: "SECRET_FILE_IN_SNAPSHOT" });
    expect(bucket.objects.size).toBe(0);
    expect(journal.ops.get(`snap-${SHA.slice(0, 12)}`)!.status).toBe("DEGRADED");
  });

  it("detects an object that R2 does not hold at the uploaded size", async () => {
    const bucket = new FakeBucket();
    const journal = new FakeJournal();
    const sb = sandbox({ bucket, bytes: 12 });
    // the sandbox reports 12 bytes but R2 ends up with a different size
    const original = sb.run;
    const run = async (argv: string[]) => {
      const result = await original(argv);
      if ((argv[2] ?? "").includes("-X PUT")) for (const key of bucket.objects.keys()) bucket.objects.set(key, Buffer.alloc(3));
      return result;
    };
    await expect(saveSnapshot({ store: store(bucket), backend: journal, runFor: () => run, log: () => undefined }, input)).rejects.toMatchObject({ code: "R2_VERIFY_FAILED" });
    expect(journal.ops.get(`snap-${SHA.slice(0, 12)}`)!.status).toBe("DEGRADED");
  });
});

describe("restoreSnapshot", () => {
  it("restores only a SAFE_TO_DESTROY save, after checking the hash", async () => {
    const bucket = new FakeBucket();
    const journal = new FakeJournal();
    const sb = sandbox({ bucket });
    const deps = { store: store(bucket), backend: journal, runFor: () => sb.run, log: () => undefined };
    expect(await restoreSnapshot(deps, { workspaceKey: KEY })).toBeNull(); // nothing saved yet
    await saveSnapshot(deps, input);
    expect(await restoreSnapshot(deps, { workspaceKey: KEY })).toEqual({ destination: "/workspace/apps/counter", name: "Counter" });
  });

  it("refuses a bundle whose hash differs from the journal", async () => {
    const bucket = new FakeBucket();
    const journal = new FakeJournal();
    const good = sandbox({ bucket });
    await saveSnapshot({ store: store(bucket), backend: journal, runFor: () => good.run, log: () => undefined }, input);
    const tampered = sandbox({ bucket, digest: "f".repeat(64) });
    await expect(restoreSnapshot({ store: store(bucket), backend: journal, runFor: () => tampered.run, log: () => undefined }, { workspaceKey: KEY })).rejects.toMatchObject({ code: "SNAPSHOT_HASH_MISMATCH" });
  });

  it("refuses journal keys outside the workspace prefix", async () => {
    const bucket = new FakeBucket();
    const journal = new FakeJournal();
    journal.ops.set("x", { status: "SAFE_TO_DESTROY", extra: { snapshotVersion: "v", manifestKey: "workspaces/other/snapshots/v.json", bundleKey: "workspaces/other/snapshots/v.tgz", bundleSha256: DIGEST, githubRevisions: { "app-1": SHA } } });
    const sb = sandbox({ bucket });
    await expect(restoreSnapshot({ store: store(bucket), backend: journal, runFor: () => sb.run, log: () => undefined }, { workspaceKey: KEY })).rejects.toMatchObject({ code: "WORKSPACE_RESTORE_FAILED" });
  });
});
