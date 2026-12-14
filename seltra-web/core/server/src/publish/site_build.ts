import { createHash } from "node:crypto";
import { SNAPSHOT_SCRIPT } from "../durability/sandbox_git.js";

/**
 * Cloudflare hosting, build half. A published app is the immutable output of `vite build` stored in R2 under
 * `sites/<tenantAppId>/<deploymentId>/`, served by the subdomain router Worker. Nothing here holds a long-lived
 * credential inside the sandbox: the sandbox gets one presigned PUT URL per output file (valid for minutes, scoped
 * to one key under this deployment's prefix), core verifies every object, and core alone writes the manifest that
 * makes the artifact servable.
 */

export type ExecResult = { exitCode: number; stdout: string; stderr: string };

export type SiteWorkspace = {
  /** Runs argv inside the sandbox. cwd must be inside /workspace. */
  run(argv: string[], cwd: string, timeoutMs?: number): Promise<ExecResult>;
  /** Paths are relative to /workspace. */
  writeFiles(files: Array<{ path: string; base64: string }>): Promise<void>;
  readFiles(paths: string[]): Promise<Array<{ path: string; base64: string }>>;
};

export type SiteStore = {
  presign(method: "PUT" | "GET", key: string, expiresSeconds?: number): string;
  head(key: string): Promise<{ size: number } | null>;
  put(key: string, data: Buffer, contentType?: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  list(prefix: string, limit?: number): Promise<string[]>;
  delete(key: string): Promise<void>;
};

export type SiteManifestFile = { size: number; sha256: string; type: string };
export type SiteManifest = {
  version: 1;
  artifactKey: string;
  sourceSha: string;
  createdAt: string;
  entry: string;
  bytes: number;
  files: Record<string, SiteManifestFile>;
};

export type SiteArtifact = {
  key: string;
  checksum: string;
  files: number;
  bytes: number;
  entry: string;
  timings: Record<string, number>;
};

export class SiteBuildError extends Error {
  constructor(readonly code: string, message: string, readonly buildLogTail?: string) {
    super(message);
  }
}

export const SITE_LIMITS = { maxFiles: 3000, maxBytes: 150 * 1024 * 1024, maxFileBytes: 25 * 1024 * 1024 } as const;
export const ARTIFACT_KEY = /^sites\/[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{6,80}$/;
/**
 * The last-known-good preview partition: `previews/<workspaceKey>-app<id>/<sha>`. Same layout as a site, but never
 * bound to a hostname (the subdomain router only serves `sites/` keys) and never touched by `pruneSites`. Core serves
 * it to the project's owner on the authenticated preview host while the sandbox wakes or is recreated.
 */
export const PREVIEW_ARTIFACT_KEY = /^previews\/[a-f0-9]{12}-app[1-9]\d{0,14}\/[a-f0-9]{12,64}$/;
const servableKey = (key: string) => ARTIFACT_KEY.test(key) || PREVIEW_ARTIFACT_KEY.test(key);
const APP_DIR = /^\/workspace\/apps\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;
const STAGE_DIR = /^\/workspace\/\.seltra-publish\/[A-Za-z0-9_-]{6,80}$/;
const SHA = /^[a-f0-9]{40,64}$/i;
/** Only browser-safe variables are baked into a published build (the same allowlist the Vercel path used). */
export const PUBLIC_BUILD_ENV = /^VITE_SELTRA_(API_URL|STORE_SLUG|SERVICES_URL|APP_ID|APP_KEY)$/;
const SAFE_PATH = /^[A-Za-z0-9._@~+-]+(?:\/[A-Za-z0-9._@~+-]+)*$/;

// Matches how the workspace runtime installs app dependencies. The sandbox runs with NODE_ENV=production, which would
// skip devDependencies (vite itself is one), so they are included. Generated apps often add dependencies without
// regenerating the lockfile, and shadcn scaffolds carry peer ranges npm rejects by default, so installs resolve
// (--no-frozen-lockfile, --legacy-peer-deps) instead of failing. The sandbox image ships npm; pnpm/yarn only when present.
const NPM_INSTALL = "npm install --include=dev --legacy-peer-deps --no-audit --no-fund";
const INSTALL =
  `if [ -f pnpm-lock.yaml ] && command -v pnpm >/dev/null 2>&1; then pnpm install --no-frozen-lockfile --prod=false || ${NPM_INSTALL}; ` +
  `elif [ -f yarn.lock ] && command -v yarn >/dev/null 2>&1; then yarn install --production=false || ${NPM_INSTALL}; ` +
  `else ${NPM_INSTALL}; fi`;

/** Walks the build output, skipping source maps (they would publish the source), and hashes every file. */
const MANIFEST_SCRIPT = [
  "const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');",
  "const root=process.argv[1],out=[];",
  "function walk(d,r){for(const n of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,n.name),q=r?r+'/'+n.name:n.name;",
  "if(n.isSymbolicLink())continue;if(n.isDirectory())walk(p,q);else if(n.isFile()&&!q.endsWith('.map')){const b=fs.readFileSync(p);",
  "out.push({p:q,s:b.length,h:crypto.createHash('sha256').update(b).digest('hex')})}}}",
  "walk(root,'');fs.writeFileSync(path.join(path.dirname(root),'manifest.json'),JSON.stringify(out));process.stdout.write(String(out.length));",
].join("");

/** Uploads every listed file to its presigned URL (bounded concurrency, retries). Prints a JSON summary only. */
const UPLOAD_SCRIPT = [
  "const fs=require('node:fs'),path=require('node:path');",
  "const job=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));let i=0;const failed=[];",
  "async function one(item){for(let a=0;a<4;a++){try{const r=await fetch(item.url,{method:'PUT',body:fs.readFileSync(path.join(job.root,item.path)),headers:{'content-type':item.type}});",
  "if(r.ok)return;}catch(e){}await new Promise(r=>setTimeout(r,400*2**a))}failed.push(item.path)}",
  "async function worker(){while(i<job.items.length){const item=job.items[i++];await one(item)}}",
  "Promise.all(Array.from({length:Math.min(12,job.items.length||1)},worker)).then(()=>process.stdout.write(JSON.stringify({uploaded:job.items.length-failed.length,failed:failed.slice(0,20)})));",
].join("");

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", json: "application/json; charset=utf-8", webmanifest: "application/manifest+json", map: "application/json",
  txt: "text/plain; charset=utf-8", xml: "application/xml; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg",
  jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon", bmp: "image/bmp",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", eot: "application/vnd.ms-fontobject",
  mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", pdf: "application/pdf",
  wasm: "application/wasm", glb: "model/gltf-binary", gltf: "model/gltf+json",
};

/** Browser-safe project-service variables (service URL, project id, PUBLISHABLE key). Never a secret: each value is shape-checked. */
const SERVICE_ENV_RULES: Record<string, RegExp> = {
  VITE_SELTRA_SERVICES_URL: /^https:\/\/[^\s"'<>]{1,300}$/i,
  VITE_SELTRA_APP_ID: /^[A-Za-z0-9_-]{8,64}$/,
  VITE_SELTRA_APP_KEY: /^pk_[A-Za-z0-9_-]{20,64}$/,
};

/**
 * The public variables baked into a published build: the store API address and slug, plus the app's project-service
 * identifiers when it needs them. Without a public https API address (plain local dev) the site is the static app only.
 */
export function publicBuildEnv(apiUrl: string, storeSlug: string, services: Record<string, string> = {}): Record<string, string> {
  if (!/^https:\/\//i.test(apiUrl)) return {};
  if (apiUrl.includes("\n") || apiUrl.length > 300 || !/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(storeSlug))
    throw new SiteBuildError("BUILD_ENV_INVALID", "Public application build configuration is invalid.");
  const values: Record<string, string> = { VITE_SELTRA_API_URL: apiUrl, VITE_SELTRA_STORE_SLUG: storeSlug };
  for (const [name, value] of Object.entries(services)) {
    if (!SERVICE_ENV_RULES[name] || typeof value !== "string" || !SERVICE_ENV_RULES[name].test(value))
      throw new SiteBuildError("BUILD_ENV_FORBIDDEN", "Only approved, well-formed project service variables may be configured.");
    values[name] = value;
  }
  return values;
}

export function contentTypeFor(file: string): string {
  const extension = /\.([A-Za-z0-9]+)$/.exec(file)?.[1]?.toLowerCase() ?? "";
  return TYPES[extension] ?? "application/octet-stream";
}

export function artifactKeyFor(tenantAppId: string, deploymentId: string): string {
  const key = `sites/${tenantAppId.replace(/[^A-Za-z0-9_-]/g, "")}/${deploymentId}`;
  if (!ARTIFACT_KEY.test(key)) throw new SiteBuildError("ARTIFACT_KEY_INVALID", "The deployment identity is invalid.");
  return key;
}

/** Local files the entry HTML needs (scripts, styles, icons, preloads); external and inline references are ignored. */
export function referencedFiles(indexHtml: string): string[] {
  const refs = new Set<string>();
  for (const match of indexHtml.matchAll(/<(?:script|link|img|source)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    const raw = match[1].trim();
    if (!raw || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) continue;
    const clean = raw.split(/[?#]/)[0].replace(/^\.?\//, "");
    if (clean && SAFE_PATH.test(clean)) refs.add(clean);
  }
  return [...refs];
}

export function mainModule(indexHtml: string): string | undefined {
  const match = /<script[^>]*\btype\s*=\s*["']module["'][^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(indexHtml)
    ?? /<script[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*\btype\s*=\s*["']module["']/i.exec(indexHtml);
  const value = match?.[1]?.split(/[?#]/)[0].replace(/^\.?\//, "");
  return value && SAFE_PATH.test(value) ? value : undefined;
}

export function manifestChecksum(files: Record<string, SiteManifestFile>): string {
  const canonical = Object.keys(files).sort().map((file) => `${file}\t${files[file].size}\t${files[file].sha256}`).join("\n");
  return createHash("sha256").update(canonical).digest("hex");
}

function redact(text: string): string {
  return text
    .replace(/https:\/\/[^\s"']*X-Amz-Signature=[^\s"']*/gi, "[presigned-url]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[REDACTED]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk_(?:live|test)_[A-Za-z0-9]{12,})\b/g, "[REDACTED TOKEN]")
    .replace(/((?:password|secret|token|api[_-]?key)\s*[:=]\s*)[^\s,;]+/gi, "$1[REDACTED]");
}

function logTail(result: ExecResult): string {
  return redact(`${result.stdout}\n${result.stderr}`.trim()).split("\n").slice(-60).join("\n").slice(-8192);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  }));
  return results;
}

export type BuildSiteInput = {
  workspace: SiteWorkspace;
  store: SiteStore;
  /** /workspace/apps/<name>: the app at exactly `sourceSha`. */
  appDir: string;
  deploymentId: string;
  artifactKey: string;
  sourceSha: string;
  /** Public build variables only (checked against PUBLIC_BUILD_ENV). */
  env: Record<string, string>;
  /** True when the app was just cloned and has no dependencies yet. */
  freshInstall?: boolean;
  onStage?: (stage: string, message: string) => void | Promise<void>;
  now?: () => number;
};

/**
 * Builds the app, uploads the output to R2 and returns the verified artifact. Every object is checked before core
 * writes the manifest, and only a deployment whose manifest verifies is ever bound to a hostname, so a half-finished
 * upload can never go live. The stage directory is always removed.
 */
export async function buildSite(input: BuildSiteInput): Promise<SiteArtifact> {
  const now = input.now ?? Date.now;
  const { workspace, store, appDir, artifactKey } = input;
  if (!APP_DIR.test(appDir)) throw new SiteBuildError("APP_PATH_INVALID", "The app directory is not inside the sandbox apps folder.");
  if (!servableKey(artifactKey)) throw new SiteBuildError("ARTIFACT_KEY_INVALID", "The deployment identity is invalid.");
  if (!SHA.test(input.sourceSha)) throw new SiteBuildError("SHA_MISMATCH", "The source revision is invalid.");
  const stageDir = `/workspace/.seltra-publish/${input.deploymentId}`;
  if (!STAGE_DIR.test(stageDir)) throw new SiteBuildError("ARTIFACT_KEY_INVALID", "The deployment identity is invalid.");
  const envArgs: string[] = [];
  for (const [name, value] of Object.entries(input.env)) {
    if (!PUBLIC_BUILD_ENV.test(name) || typeof value !== "string" || /[\r\n\0]/.test(value) || value.length > 500)
      throw new SiteBuildError("BUILD_ENV_FORBIDDEN", "Only approved public build variables may be used.");
    envArgs.push(`${name}=${value}`);
  }
  const timings: Record<string, number> = {};
  const stage = async (name: string, message: string) => { await input.onStage?.(name, message); };
  const relStage = stageDir.slice("/workspace/".length);

  try {
    // 1. The exact revision. Saves snapshot the working tree onto a side ref (the runtime keeps its own branch), so
    //    the check is content, not HEAD: the working tree, snapshotted the same way the save does, must be exactly
    //    the saved commit's tree.
    let started = now();
    const expected = await workspace.run(["git", "rev-parse", "--verify", `${input.sourceSha}^{tree}`], appDir, 20_000);
    const actual = await workspace.run(["sh", "-c", SNAPSHOT_SCRIPT], appDir, 60_000);
    const expectedTree = expected.stdout.trim();
    if (expected.exitCode !== 0 || actual.exitCode !== 0 || !/^[a-f0-9]{40,64}$/.test(expectedTree) || actual.stdout.trim().split(/\s+/).pop() !== expectedTree)
      throw new SiteBuildError("SHA_MISMATCH", "The workspace does not match the saved revision.");
    timings.sourceMs = now() - started;

    // 2. Dependencies (a warm workspace already has them) and the build, into a private stage directory.
    await stage("install", "Installing dependencies.");
    started = now();
    const install = async () => {
      const result = await workspace.run(["sh", "-c", INSTALL], appDir, 300_000);
      if (result.exitCode !== 0) throw new SiteBuildError("BUILD_FAILED", "Dependencies could not be installed.", logTail(result));
    };
    const hasDeps = !input.freshInstall && (await workspace.run(["test", "-d", "node_modules"], appDir, 10_000)).exitCode === 0;
    if (!hasDeps) await install();
    timings.installMs = now() - started;

    await stage("build", "Building the application.");
    started = now();
    // @swc/core (used by the React SWC plugin) rejects every native-binding cache location in the sandbox unless its
    // security check is skipped; the sandbox is single-user and single-tenant (same setting as the sandbox image).
    // Passed explicitly so a build never depends on which image version the sandbox runs.
    const buildArgv = ["env", "SWC_NATIVE_BINDING_CACHE=/workspace/.swc-cache", "SWC_NATIVE_BINDING_CACHE_SKIP_SECURITY_CHECK=1", ...envArgs, "npm", "run", "build", "--", "--outDir", `${stageDir}/dist`, "--emptyOutDir"];
    let build = await workspace.run(buildArgv, appDir, 360_000);
    if (build.exitCode !== 0 && hasDeps) {
      // A dependency added since the workspace was installed: install once, then build again.
      await install();
      build = await workspace.run(buildArgv, appDir, 360_000);
    }
    if (build.exitCode !== 0) throw new SiteBuildError("BUILD_FAILED", "The application did not build.", logTail(build));
    timings.buildMs = now() - started;

    // 3. What was produced (hashed in the sandbox, read back through the signed files route).
    await stage("verify", "Checking the build output.");
    started = now();
    const listed = await workspace.run(["node", "-e", MANIFEST_SCRIPT, `${stageDir}/dist`], "/workspace", 120_000);
    if (listed.exitCode !== 0) throw new SiteBuildError("BUILD_OUTPUT_INVALID", "The build output could not be read.", logTail(listed));
    const [manifestFile] = await workspace.readFiles([`${relStage}/manifest.json`]);
    if (!manifestFile) throw new SiteBuildError("BUILD_OUTPUT_INVALID", "The build output could not be read.");
    const rows = JSON.parse(Buffer.from(manifestFile.base64, "base64").toString("utf8")) as Array<{ p: string; s: number; h: string }>;
    if (!Array.isArray(rows) || rows.length === 0) throw new SiteBuildError("BUILD_OUTPUT_INVALID", "The build produced no files.");
    if (rows.length > SITE_LIMITS.maxFiles) throw new SiteBuildError("BUILD_OUTPUT_TOO_LARGE", `The build produced more than ${SITE_LIMITS.maxFiles} files.`);
    const files: Record<string, SiteManifestFile> = {};
    let bytes = 0;
    for (const row of rows) {
      if (typeof row?.p !== "string" || !SAFE_PATH.test(row.p) || row.p.split("/").includes("..") || !Number.isSafeInteger(row.s) || !/^[a-f0-9]{64}$/.test(row.h))
        throw new SiteBuildError("BUILD_OUTPUT_INVALID", "The build produced a file with an unsupported name.");
      if (row.s > SITE_LIMITS.maxFileBytes) throw new SiteBuildError("BUILD_OUTPUT_TOO_LARGE", `${row.p} is larger than ${SITE_LIMITS.maxFileBytes / 1024 / 1024} MB.`);
      bytes += row.s;
      files[row.p] = { size: row.s, sha256: row.h, type: contentTypeFor(row.p) };
    }
    if (bytes > SITE_LIMITS.maxBytes) throw new SiteBuildError("BUILD_OUTPUT_TOO_LARGE", "The build output is too large to publish.");
    if (!files["index.html"]) throw new SiteBuildError("BUILD_OUTPUT_INVALID", "The build did not produce index.html.");
    const [indexFile] = await workspace.readFiles([`${relStage}/dist/index.html`]);
    const indexHtml = indexFile ? Buffer.from(indexFile.base64, "base64").toString("utf8") : "";
    const entry = mainModule(indexHtml);
    if (!entry || !files[entry]) throw new SiteBuildError("BUILD_OUTPUT_INVALID", "index.html does not load a built application script.");
    const missing = referencedFiles(indexHtml).filter((file) => !files[file]);
    if (missing.length) throw new SiteBuildError("BUILD_OUTPUT_INVALID", `index.html references files that were not built: ${missing.slice(0, 5).join(", ")}.`);
    timings.verifyMs = now() - started;

    // 4. Upload straight from the sandbox to R2, then prove every object landed with the right size.
    await stage("upload", "Uploading the application.");
    started = now();
    const job = {
      root: `${stageDir}/dist`,
      items: Object.entries(files).map(([path, meta]) => ({ path, type: meta.type, url: store.presign("PUT", `${artifactKey}/files/${path}`, 900) })),
    };
    await workspace.writeFiles([{ path: `${relStage}/upload.json`, base64: Buffer.from(JSON.stringify(job)).toString("base64") }]);
    const uploaded = await workspace.run(["node", "-e", UPLOAD_SCRIPT, `${stageDir}/upload.json`], "/workspace", 600_000);
    let summary: { uploaded?: number; failed?: string[] } = {};
    try { summary = JSON.parse(uploaded.stdout.trim() || "{}"); } catch { /* checked below */ }
    if (uploaded.exitCode !== 0 || (summary.failed?.length ?? 1) > 0)
      throw new SiteBuildError("ARTIFACT_UPLOAD_FAILED", `The application files could not be uploaded${summary.failed?.length ? ` (${summary.failed.length} failed)` : ""}.`);
    const wrong = (await mapLimit(Object.entries(files), 8, async ([path, meta]) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const object = await store.head(`${artifactKey}/files/${path}`).catch(() => undefined);
        if (object?.size === meta.size) return null;
        if (object === null) break; // definitely missing; a transient error (undefined) is retried
        await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
      }
      return path;
    })).filter((path): path is string => path !== null);
    if (wrong.length) throw new SiteBuildError("ARTIFACT_UPLOAD_FAILED", `${wrong.length} uploaded file(s) did not verify (${wrong.slice(0, 5).join(", ")}).`);
    timings.uploadMs = now() - started;

    // 5. The manifest (written by core, never by the sandbox) is what makes the prefix servable.
    const manifest: SiteManifest = { version: 1, artifactKey, sourceSha: input.sourceSha, createdAt: new Date(now()).toISOString(), entry, bytes, files };
    await store.put(`${artifactKey}/manifest.json`, Buffer.from(JSON.stringify(manifest)), "application/json");
    return { key: artifactKey, checksum: manifestChecksum(files), files: rows.length, bytes, entry, timings };
  } finally {
    await workspace.run(["rm", "-rf", stageDir], "/workspace", 60_000).catch(() => undefined);
  }
}

/** The manifest of a stored artifact, or undefined when it is missing or malformed (never servable then). */
export async function readSiteManifest(store: SiteStore, artifactKey: string): Promise<SiteManifest | undefined> {
  if (!servableKey(artifactKey)) return undefined;
  try {
    const manifest = JSON.parse((await store.get(`${artifactKey}/manifest.json`)).toString("utf8")) as SiteManifest;
    if (manifest?.version !== 1 || manifest.artifactKey !== artifactKey || !manifest.files?.["index.html"] || !manifest.files[manifest.entry]) return undefined;
    return manifest;
  } catch {
    return undefined;
  }
}

/**
 * Deletes this app's artifacts that are not in `keep` (the live one and recent rollback targets). Best effort and
 * idempotent: anything it fails to delete is retried on the next successful publish.
 */
export async function pruneSites(store: SiteStore, tenantAppId: string, keep: string[]): Promise<{ deleted: number }> {
  const prefix = `sites/${tenantAppId.replace(/[^A-Za-z0-9_-]/g, "")}/`;
  const kept = new Set(keep.filter((key) => key.startsWith(prefix)));
  if (!kept.size) return { deleted: 0 };
  const keys = await store.list(prefix);
  const doomed = keys.filter((key) => {
    const artifact = key.split("/").slice(0, 3).join("/");
    return ARTIFACT_KEY.test(artifact) && !kept.has(artifact);
  });
  // Delete the manifest first so a partly deleted artifact is never servable.
  doomed.sort((a, b) => Number(b.endsWith("/manifest.json")) - Number(a.endsWith("/manifest.json")));
  let deleted = 0;
  await mapLimit(doomed, 16, async (key) => { await store.delete(key).then(() => { deleted += 1; }).catch(() => undefined); });
  return { deleted };
}
