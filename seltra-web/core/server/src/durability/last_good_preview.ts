import { PREVIEW_ARTIFACT_KEY, readSiteManifest, type SiteArtifact, type SiteManifest, type SiteStore } from "../publish/site_build.js";

/**
 * Last-known-good preview.
 *
 * After a build turn is saved (GitHub + R2 snapshot), the saved revision is built once more into a private R2
 * partition, `previews/<workspaceKey>-app<id>/<sha>/`, with the same verified pipeline as publishing. A pointer,
 * `previews/<workspaceKey>-app<id>/latest.json`, names the newest artifact whose build succeeded. A build that fails
 * leaves the pointer where it was, so the pointer always names a version that built.
 *
 * When a merchant comes back after the sandbox slept or was destroyed, Core serves that artifact on its own
 * authenticated preview host (`ws-<key>-app-<id>-lg`) straight from R2, in about a second, while the sandbox wakes or
 * is recreated in the background. Nothing here wakes a sandbox.
 */
export type LastGoodPointer = {
  version: 1;
  artifactKey: string;
  sourceSha: string;
  createdAt: string;
};

export type LastGoodDeps = {
  store: SiteStore;
  /** Builds `appDir` (which must be exactly `sha`) into `artifactKey` inside the workspace's own sandbox. */
  build: (input: { workspaceKey: string; appDir: string; artifactKey: string; sha: string; env: Record<string, string> }) => Promise<SiteArtifact>;
  log?: (record: Record<string, unknown>) => void;
  now?: () => number;
};

const WORKSPACE_KEY = /^[a-f0-9]{12}$/;

/** The last lines of a failed install or build (already redacted by site_build), so a failure names its cause. */
function buildLogTail(error: unknown): { logTail?: string } {
  const tail = (error as { buildLogTail?: unknown })?.buildLogTail;
  if (typeof tail !== "string" || !tail) return {};
  return { logTail: tail.split("\n").slice(-12).join("\n").slice(-1500) };
}
const SHA = /^[a-f0-9]{40,64}$/;
const SAFE_PATH = /^[A-Za-z0-9][A-Za-z0-9._@~+-]*(?:\/[A-Za-z0-9._@~+-]+)*$/;
const KEEP_ARTIFACTS = 2;
const MANIFEST_TTL_MS = 30_000;

export function previewPartition(workspaceKey: string, appId: number): string {
  if (!WORKSPACE_KEY.test(workspaceKey) || !Number.isSafeInteger(appId) || appId < 1)
    throw new Error("Invalid preview identity.");
  return `previews/${workspaceKey}-app${appId}`;
}

export function previewArtifactKey(workspaceKey: string, appId: number, sha: string): string {
  const key = `${previewPartition(workspaceKey, appId)}/${sha.slice(0, 40)}`;
  if (!PREVIEW_ARTIFACT_KEY.test(key)) throw new Error("Invalid preview revision.");
  return key;
}

/** The label of the last-good preview host for one app (`ws-<key>-app-<id>-lg`). */
export function lastGoodLabel(workspaceKey: string, appId: number): string {
  return `ws-${workspaceKey}-app-${appId}-lg`;
}

export function parseLastGoodLabel(label: string): { workspaceKey: string; appId: number } | undefined {
  const match = /^ws-([a-f0-9]{12})-app-([1-9]\d{0,14})-lg$/.exec(label);
  return match ? { workspaceKey: match[1], appId: Number(match[2]) } : undefined;
}

/**
 * Which stored file answers `pathname`: the file itself, or index.html for an app route (a path without a file
 * extension), so client-side routing works on a refresh. A missing asset is a 404, never the app shell.
 */
export function resolvePreviewFile(manifest: Pick<SiteManifest, "files">, pathname: string): string | undefined {
  let path: string;
  try {
    path = decodeURIComponent(pathname).replace(/^\/+/, "");
  } catch {
    return undefined;
  }
  if (path === "") return "index.html";
  if (!SAFE_PATH.test(path) || path.split("/").includes("..")) return undefined;
  if (manifest.files[path]) return path;
  if (manifest.files[`${path}/index.html`]) return `${path}/index.html`;
  const last = path.split("/").pop() ?? "";
  return last.includes(".") ? undefined : "index.html";
}

export class LastGoodPreviews {
  private readonly inflight = new Map<string, Promise<LastGoodPointer | undefined>>();
  private readonly manifests = new Map<string, { at: number; pointer?: LastGoodPointer; manifest?: SiteManifest }>();
  private readonly now: () => number;

  constructor(private readonly deps: LastGoodDeps) {
    this.now = deps.now ?? Date.now;
  }

  private log(record: Record<string, unknown>): void {
    (this.deps.log ?? ((r) => console.info(JSON.stringify(r))))(record);
  }

  async pointer(workspaceKey: string, appId: number): Promise<LastGoodPointer | undefined> {
    try {
      const raw = JSON.parse((await this.deps.store.get(`${previewPartition(workspaceKey, appId)}/latest.json`)).toString("utf8")) as LastGoodPointer;
      if (raw?.version !== 1 || typeof raw.artifactKey !== "string" || !raw.artifactKey.startsWith(`${previewPartition(workspaceKey, appId)}/`) || !PREVIEW_ARTIFACT_KEY.test(raw.artifactKey))
        return undefined;
      return raw;
    } catch {
      return undefined;
    }
  }

  /** The newest servable artifact, cached briefly so a page's many asset requests cost one R2 read. */
  async current(workspaceKey: string, appId: number): Promise<{ pointer: LastGoodPointer; manifest: SiteManifest } | undefined> {
    const cacheKey = `${workspaceKey}:${appId}`;
    const cached = this.manifests.get(cacheKey);
    if (cached && this.now() - cached.at < MANIFEST_TTL_MS)
      return cached.pointer && cached.manifest ? { pointer: cached.pointer, manifest: cached.manifest } : undefined;
    const pointer = await this.pointer(workspaceKey, appId);
    const manifest = pointer ? await readSiteManifest(this.deps.store, pointer.artifactKey) : undefined;
    this.manifests.set(cacheKey, { at: this.now(), pointer, manifest });
    return pointer && manifest ? { pointer, manifest } : undefined;
  }

  /** One stored file of the current artifact, or undefined (404). */
  async file(workspaceKey: string, appId: number, pathname: string): Promise<{ body: Buffer; type: string; immutable: boolean; sourceSha: string } | undefined> {
    const current = await this.current(workspaceKey, appId);
    if (!current) return undefined;
    const file = resolvePreviewFile(current.manifest, pathname);
    if (!file) return undefined;
    const meta = current.manifest.files[file];
    const body = await this.deps.store.get(`${current.pointer.artifactKey}/files/${file}`).catch(() => undefined);
    if (!body || body.length !== meta.size) return undefined;
    return { body, type: meta.type, immutable: file !== "index.html" && file.startsWith("assets/"), sourceSha: current.pointer.sourceSha };
  }

  /**
   * Builds and records the last-good preview for a saved revision. Never throws: a preview is an accelerator, so a
   * failure is logged and the previous last-good version stays. Concurrent calls for the same revision share one
   * build, and a revision that is already current is not rebuilt.
   */
  capture(input: { workspaceKey: string; appId: number; appDir: string; sha: string; env: Record<string, string> }): Promise<LastGoodPointer | undefined> {
    if (!SHA.test(input.sha)) return Promise.resolve(undefined);
    const key = `${input.workspaceKey}:${input.appId}:${input.sha}`;
    const running = this.inflight.get(key);
    if (running) return running;
    const job = this.captureOnce(input).finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return job;
  }

  private async captureOnce(input: { workspaceKey: string; appId: number; appDir: string; sha: string; env: Record<string, string> }): Promise<LastGoodPointer | undefined> {
    const startedAt = this.now();
    try {
      const partition = previewPartition(input.workspaceKey, input.appId);
      const existing = await this.pointer(input.workspaceKey, input.appId);
      if (existing?.sourceSha === input.sha) return existing;
      const artifactKey = previewArtifactKey(input.workspaceKey, input.appId, input.sha);
      const artifact = await this.deps.build({ workspaceKey: input.workspaceKey, appDir: input.appDir, artifactKey, sha: input.sha, env: input.env });
      const pointer: LastGoodPointer = { version: 1, artifactKey, sourceSha: input.sha, createdAt: new Date(this.now()).toISOString() };
      await this.deps.store.put(`${partition}/latest.json`, Buffer.from(JSON.stringify(pointer)), "application/json");
      this.manifests.delete(`${input.workspaceKey}:${input.appId}`);
      const pruned = await this.prune(partition, [artifactKey, existing?.artifactKey].filter((value): value is string => Boolean(value)));
      this.log({ event: "last_good_preview_captured", workspace: input.workspaceKey, appId: input.appId, sha: input.sha.slice(0, 12), files: artifact.files, bytes: artifact.bytes, timings: artifact.timings, pruned, durationMs: this.now() - startedAt });
      return pointer;
    } catch (error) {
      this.log({ event: "last_good_preview_failed", workspace: input.workspaceKey, appId: input.appId, sha: input.sha.slice(0, 12), code: (error as { code?: unknown })?.code ?? "UNKNOWN", message: error instanceof Error ? error.message.slice(0, 200) : "unknown", ...buildLogTail(error), durationMs: this.now() - startedAt });
      return undefined;
    }
  }

  /** Deletes older artifacts of this app, keeping the current one and the one before it. Best effort. */
  private async prune(partition: string, keep: string[]): Promise<number> {
    const kept = new Set(keep.slice(0, KEEP_ARTIFACTS));
    const keys = await this.deps.store.list(`${partition}/`).catch(() => [] as string[]);
    const doomed = keys.filter((key) => {
      const artifact = key.split("/").slice(0, 3).join("/");
      return PREVIEW_ARTIFACT_KEY.test(artifact) && !kept.has(artifact);
    });
    // Manifest first, so a partly deleted artifact is never servable.
    doomed.sort((a, b) => Number(b.endsWith("/manifest.json")) - Number(a.endsWith("/manifest.json")));
    let deleted = 0;
    for (const key of doomed) await this.deps.store.delete(key).then(() => { deleted += 1; }, () => undefined);
    return deleted;
  }
}
