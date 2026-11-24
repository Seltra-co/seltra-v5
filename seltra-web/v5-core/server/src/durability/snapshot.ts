import { createHash } from "node:crypto";
import type { R2Store } from "./r2.js";
import { SECRET_FILE, TEMPLATE_FILE, type SandboxRun } from "./sandbox_git.js";

/**
 * Step 3C: what lives where, and in which order it becomes durable.
 *
 *   GitHub  source of truth for the app source (one commit per save point, verified with ls-remote).
 *   R2      one immutable, content-addressed bundle of the saved working tree (no node_modules, no
 *           secrets) and its manifest, so a project can be rebuilt without GitHub and large assets
 *           survive. Objects are never modified: a key already names its content.
 *   Neon    the journal (workspace_persistence_operations). It records, in order, that GitHub was
 *           verified, that R2 was verified, and only then that the save is SAFE_TO_DESTROY.
 *   Sandbox working copy and caches only. Never the only copy of anything that matters.
 *
 * Order for one save point: Neon begin -> GitHub sha verified (SOURCE_VERIFIED) -> bundle built in
 * the sandbox -> uploaded straight to R2 -> size verified -> manifest written and read back ->
 * SNAPSHOT_VERIFIED -> SAFE_TO_DESTROY. A save that stops anywhere before the last step is never
 * reported as durable, and a restore only ever reads a SAFE_TO_DESTROY record.
 */

export type SnapshotBackend = {
  begin(input: { userId: string; workspaceKey: string; operationId: string; reason: string }): Promise<{ status?: string; idempotent?: boolean }>;
  transition(input: {
    userId: string;
    workspaceKey: string;
    operationId: string;
    status: "SOURCE_VERIFIED" | "SNAPSHOT_VERIFIED" | "SAFE_TO_DESTROY" | "DEGRADED";
    githubRevisions?: Record<string, string>;
    snapshotVersion?: string;
    manifestKey?: string;
    bundleKey?: string;
    bundleSha256?: string;
    errorCode?: string;
  }): Promise<unknown>;
  latest(input: { workspaceKey: string }): Promise<{
    status?: string;
    operationId?: string;
    snapshotVersion?: string;
    manifestKey?: string;
    bundleKey?: string;
    bundleSha256?: string;
    githubRevisions?: Record<string, string>;
  }>;
};

export type SnapshotDeps = {
  store: R2Store;
  backend: SnapshotBackend;
  runFor: (workspaceKey: string) => SandboxRun;
  log?: (record: Record<string, unknown>) => void;
};

export class SnapshotError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

type Manifest = {
  version: 1;
  snapshotVersion: string;
  operationId: string;
  createdAt: string;
  workspaceKey: string;
  bundleKey: string;
  bundleSha256: string;
  bundleBytes: number;
  apps: Array<{ id: number; folder: string; name: string; sha: string; files: number }>;
};

const SHA = /^[0-9a-f]{40,64}$/i;
const SHA256 = /^[0-9a-f]{64}$/i;
const WORKSPACE_KEY = /^[a-f0-9]{12}$/;
const FOLDER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;
const MAX_BUNDLE_BYTES = 80 * 1024 * 1024;
const MAX_FILES = 8000;

const prefix = (workspaceKey: string) => `workspaces/${workspaceKey}/snapshots/`;

function log(deps: SnapshotDeps, record: Record<string, unknown>): void {
  (deps.log ?? ((r) => console.info(JSON.stringify(r))))(record);
}

function failureCode(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" ? code.slice(0, 80) : "SNAPSHOT_FAILED";
}

const LIST_FILES = 'git ls-files -co --exclude-standard -z | tr "\\0" "\\n"';
const BUILD_BUNDLE = [
  "set -e",
  'out="$1"',
  // Sorted, zero timestamps and owners, gzip without a name/time: the same tree always gives the same
  // bytes, so a repeated save finds its object already in R2 and uploads nothing.
  'git ls-files -co --exclude-standard -z | tar --null -T - --ignore-failed-read --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf - | gzip -n > "$out"',
  'sha256sum "$out" | cut -d" " -f1',
  'stat -c %s "$out"',
].join("\n");
const UPLOAD = 'curl --fail --silent --show-error --max-time 300 -X PUT -H "content-type: application/gzip" -T "$1" "$2"';
const DOWNLOAD = 'curl --fail --silent --show-error --max-time 300 -o "$1" "$2"';

export async function saveSnapshot(
  deps: SnapshotDeps,
  input: {
    userId: string;
    workspaceKey: string;
    appId: number;
    appDir: string;
    appName: string;
    sha: string;
  },
): Promise<"durable" | "already_durable"> {
  const { workspaceKey, userId, sha } = input;
  if (!WORKSPACE_KEY.test(workspaceKey)) throw new SnapshotError("WORKSPACE_FORBIDDEN", "Workspace key is invalid.");
  if (!SHA.test(sha)) throw new SnapshotError("SHA_INVALID", "Saved revision is invalid.");
  const folder = input.appDir.split("/").pop() ?? "";
  if (!input.appDir.startsWith("/workspace/apps/") || !FOLDER.test(folder))
    throw new SnapshotError("APP_PATH_FORBIDDEN", "App folder is outside the sandbox apps directory.");
  const startedAt = Date.now();
  const operationId = `snap-${sha.slice(0, 12)}`;
  const run = deps.runFor(workspaceKey);
  const identity = { userId, workspaceKey, operationId };
  const begun = await deps.backend.begin({ userId, workspaceKey, operationId, reason: "save" });
  if (begun.idempotent && begun.status === "SAFE_TO_DESTROY") return "already_durable";
  const tmp = `/workspace/tmp/seltra-snapshot-${operationId}.tgz`;
  try {
    await deps.backend.transition({ ...identity, status: "SOURCE_VERIFIED", githubRevisions: { [`app-${input.appId}`]: sha } });

    const listed = await run(["sh", "-c", LIST_FILES], input.appDir, 60_000);
    if (listed.exitCode !== 0) throw new SnapshotError("SNAPSHOT_LIST_FAILED", "Could not list the files to save.");
    const files = listed.stdout.split("\n").filter(Boolean);
    if (files.length > MAX_FILES) throw new SnapshotError("SNAPSHOT_TOO_MANY_FILES", "The project has too many files to snapshot.");
    if (files.some((file) => SECRET_FILE.test(file) && !TEMPLATE_FILE.test(file)))
      throw new SnapshotError("SECRET_FILE_IN_SNAPSHOT", "A secret-looking file would be saved; refusing.");

    const built = await run(["sh", "-c", BUILD_BUNDLE, "sh", tmp], input.appDir, 180_000);
    const [digest, sizeText] = built.stdout.trim().split("\n");
    const bundleBytes = Number(sizeText);
    if (built.exitCode !== 0 || !SHA256.test(digest ?? "") || !Number.isSafeInteger(bundleBytes) || bundleBytes <= 0)
      throw new SnapshotError("SNAPSHOT_BUNDLE_FAILED", "Could not build the snapshot bundle.");
    if (bundleBytes > MAX_BUNDLE_BYTES) throw new SnapshotError("SNAPSHOT_TOO_LARGE", "The snapshot bundle is too large.");

    const snapshotVersion = sha.slice(0, 12);
    const bundleKey = `${prefix(workspaceKey)}${snapshotVersion}-${digest.slice(0, 16)}.tgz`;
    const manifestKey = `${prefix(workspaceKey)}${snapshotVersion}.json`;

    const existing = await deps.store.head(bundleKey);
    if (!existing || existing.size !== bundleBytes) {
      const uploaded = await run(["sh", "-c", UPLOAD, "sh", tmp, deps.store.presign("PUT", bundleKey, 900)], "/workspace/tmp", 330_000);
      // curl's stderr can echo the URL; the response is never logged.
      if (uploaded.exitCode !== 0) throw new SnapshotError("R2_UPLOAD_FAILED", "Uploading the bundle to R2 failed.");
    }
    const stored = await deps.store.head(bundleKey);
    if (!stored || stored.size !== bundleBytes) throw new SnapshotError("R2_VERIFY_FAILED", "R2 does not hold the bundle that was uploaded.");

    const manifest: Manifest = {
      version: 1,
      snapshotVersion,
      operationId,
      createdAt: new Date().toISOString(),
      workspaceKey,
      bundleKey,
      bundleSha256: digest.toLowerCase(),
      bundleBytes,
      apps: [{ id: input.appId, folder, name: input.appName, sha, files: files.length }],
    };
    await deps.store.put(manifestKey, Buffer.from(JSON.stringify(manifest)), "application/json");
    const readBack = JSON.parse((await deps.store.get(manifestKey)).toString("utf8")) as Manifest;
    if (readBack.bundleKey !== bundleKey || readBack.bundleSha256 !== manifest.bundleSha256 || readBack.operationId !== operationId)
      throw new SnapshotError("SNAPSHOT_MANIFEST_MISMATCH", "The stored manifest does not match what was written.");

    await deps.backend.transition({ ...identity, status: "SNAPSHOT_VERIFIED", snapshotVersion, manifestKey, bundleKey, bundleSha256: manifest.bundleSha256 });
    await deps.backend.transition({ ...identity, status: "SAFE_TO_DESTROY" });
    log(deps, { event: "durability_snapshot", workspace: workspaceKey, op: operationId, files: files.length, bytes: bundleBytes, durationMs: Date.now() - startedAt });
    return "durable";
  } catch (error) {
    await deps.backend.transition({ ...identity, status: "DEGRADED", errorCode: failureCode(error) }).catch(() => undefined);
    throw error;
  } finally {
    await run(["rm", "-f", tmp], "/workspace/tmp", 15_000).catch(() => undefined);
  }
}

/**
 * Rebuilds the saved app from R2 into an empty sandbox. Only a SAFE_TO_DESTROY journal record is
 * read; its keys must sit under this workspace's prefix, the manifest must agree with the journal,
 * and the downloaded bytes must hash to the recorded sha256 before anything is extracted.
 */
export async function restoreSnapshot(
  deps: SnapshotDeps,
  input: { workspaceKey: string },
): Promise<{ destination: string; name: string } | null> {
  const { workspaceKey } = input;
  if (!WORKSPACE_KEY.test(workspaceKey)) throw new SnapshotError("WORKSPACE_FORBIDDEN", "Workspace key is invalid.");
  const startedAt = Date.now();
  const latest = await deps.backend.latest({ workspaceKey });
  if (latest.status !== "SAFE_TO_DESTROY") return null;
  if (!latest.manifestKey || !latest.bundleKey || !latest.bundleSha256 || !latest.operationId || !latest.snapshotVersion)
    throw new SnapshotError("WORKSPACE_RESTORE_FAILED", "The journal has no complete safe save.");
  const root = prefix(workspaceKey);
  if (!latest.manifestKey.startsWith(root) || !latest.bundleKey.startsWith(root) || latest.manifestKey.includes("..") || latest.bundleKey.includes(".."))
    throw new SnapshotError("WORKSPACE_RESTORE_FAILED", "The journal references objects outside this workspace.");
  const manifest = JSON.parse((await deps.store.get(latest.manifestKey)).toString("utf8")) as Manifest;
  if (
    manifest.version !== 1 || manifest.operationId !== latest.operationId || manifest.snapshotVersion !== latest.snapshotVersion ||
    manifest.bundleKey !== latest.bundleKey || manifest.bundleSha256 !== latest.bundleSha256 || !manifest.apps?.length
  )
    throw new SnapshotError("WORKSPACE_RESTORE_FAILED", "R2 and the journal disagree about this save.");
  const app = manifest.apps[0];
  if (!FOLDER.test(app.folder)) throw new SnapshotError("APP_PATH_FORBIDDEN", "The saved app folder is invalid.");
  const destination = `/workspace/apps/${app.folder}`;
  const run = deps.runFor(workspaceKey);
  const tmp = `/workspace/tmp/seltra-restore-${manifest.snapshotVersion}.tgz`;
  try {
    const free = await run(
      ["sh", "-c", 'test ! -e "$1" || { test -d "$1" && [ -z "$(ls -A "$1")" ]; }', "sh", destination],
      "/workspace/apps",
    );
    if (free.exitCode !== 0) throw new SnapshotError("RESTORE_TARGET_EXISTS", "The restore destination already has files.");
    const downloaded = await run(["sh", "-c", DOWNLOAD, "sh", tmp, deps.store.presign("GET", latest.bundleKey, 600)], "/workspace/tmp", 330_000);
    if (downloaded.exitCode !== 0) throw new SnapshotError("R2_DOWNLOAD_FAILED", "Downloading the bundle from R2 failed.");
    const hashed = await run(["sh", "-c", 'sha256sum "$1" | cut -d" " -f1', "sh", tmp], "/workspace/tmp", 60_000);
    if (hashed.exitCode !== 0 || hashed.stdout.trim().toLowerCase() !== latest.bundleSha256.toLowerCase())
      throw new SnapshotError("SNAPSHOT_HASH_MISMATCH", "The downloaded bundle does not match its recorded hash.");
    const extracted = await run(["sh", "-c", 'mkdir -p "$2" && tar -xzf "$1" -C "$2"', "sh", tmp, destination], "/workspace/apps", 180_000);
    if (extracted.exitCode !== 0) throw new SnapshotError("WORKSPACE_RESTORE_FAILED", "Extracting the bundle failed.");
  } finally {
    await run(["rm", "-f", tmp], "/workspace/tmp", 15_000).catch(() => undefined);
  }
  log(deps, { event: "durability_snapshot_restore", workspace: workspaceKey, op: latest.operationId, durationMs: Date.now() - startedAt });
  return { destination, name: app.name };
}

export function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}
