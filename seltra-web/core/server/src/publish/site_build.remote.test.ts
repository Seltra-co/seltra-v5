import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createExecutionProvider } from "../execution_provider.js";
import { GithubApp } from "../durability/github_app.js";
import { R2Store } from "../durability/r2.js";
import { createCloudflareHosting } from "./cloudflare_hosting.js";

/**
 * Real end-to-end check of Cloudflare hosting against STAGING resources only:
 *   real sandbox gateway -> disposable build container -> exact GitHub revision -> vite build -> presigned upload to the
 *   staging bucket -> route record -> staging router Worker on workers.dev (x-seltra-test-host) -> public fetches.
 * Everything it creates is deleted at the end. Run from seltra-web/core:
 *   RUN_REMOTE=1 SITE_SMOKE_ENV=.env.web SITE_SMOKE_STAGING_URL=https://<staging-router>.workers.dev \
 *   npx vitest run --config server/vitest.config.ts src/publish/site_build.remote.test.ts
 * Optional: SITE_SMOKE_REPO=<repo name in the GitHub org>, SITE_SMOKE_REPORT=<path for the JSON timing report>.
 */
const enabled = process.env.RUN_REMOTE === "1" && Boolean(process.env.SITE_SMOKE_STAGING_URL);

function loadEnv(file: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match && match[2] !== "") env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

describe.skipIf(!enabled)("Cloudflare hosting, staging end to end", () => {
  it("builds a real revision in a disposable sandbox and serves it through the staging router", async () => {
    const env = loadEnv(path.resolve(process.cwd(), process.env.SITE_SMOKE_ENV ?? ".env.web"));
    const STAGING_BUCKET = "seltra-routes-staging";
    env.R2_BUCKET_SITES = STAGING_BUCKET;
    env.R2_BUCKET_ROUTES = STAGING_BUCKET;
    const provider = createExecutionProvider(env);
    await provider.assertReady();
    const created = createCloudflareHosting(env, provider);
    expect(created).toBeTruthy();
    const github = GithubApp.fromEnv(env) as GithubApp;
    const routes = R2Store.fromEnv({ ...env, R2_BUCKET_WORKSPACES: STAGING_BUCKET, R2_BUCKET_NAME: "" }) as R2Store;

    // Pick the revision: the newest pushed repository in the org (or SITE_SMOKE_REPO), at its default branch head.
    const token = await github.installationToken();
    const gh = async (route: string) => {
      const response = await fetch(`https://api.github.com${route}`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } });
      if (!response.ok) throw new Error(`GitHub ${route} -> ${response.status}`);
      return response.json() as Promise<any>;
    };
    const repos = (await gh("/installation/repositories?per_page=100")).repositories as Array<{ name: string; full_name: string; default_branch: string; pushed_at: string; private: boolean; size: number }>;
    const wanted = process.env.SITE_SMOKE_REPO;
    const repo = (wanted ? repos.filter((r) => r.name === wanted) : repos.filter((r) => r.private && r.size > 0).sort((a, b) => b.pushed_at.localeCompare(a.pushed_at)))[0];
    expect(repo, "a private generated-app repository").toBeTruthy();
    const sha = (await gh(`/repos/${repo.full_name}/commits/${repo.default_branch}`)).sha as string;
    await github.revoke(token);

    const deploymentId = `smoke${Date.now()}`;
    const artifactKey = `sites/smoke/${deploymentId}`;
    const stages: Array<{ stage: string; at: number }> = [];
    const started = Date.now();
    const report: Record<string, unknown> = { repo: repo.name, sha: sha.slice(0, 12), startedAt: new Date(started).toISOString() };
    try {
      const artifact = await created!.hosting.buildFromRevision({
        deploymentId, artifactKey, repoFullName: repo.full_name, branch: repo.default_branch, sha, env: {},
        onStage: async (stage) => { stages.push({ stage, at: Date.now() - started }); },
      });
      report.buildAndUploadMs = Date.now() - started;
      report.stages = stages;
      report.artifact = { files: artifact.files, bytes: artifact.bytes, entry: artifact.entry, timings: artifact.timings };
      const manifest = await created!.hosting.readManifest(artifactKey);
      expect(manifest?.sourceSha).toBe(sha);

      // Bind a disposable staging hostname and fetch through the staging router.
      const slug = "seltra-smoke-test";
      const record = { v: 2, provider: "cloudflare", slug, tenantId: "smoke", appId: "smoke", deploymentId, site: artifactKey, entry: artifact.entry, sha, updatedAt: new Date().toISOString() };
      await routes.put(`routes/${slug}.json`, Buffer.from(JSON.stringify(record)), "application/json");
      const base = process.env.SITE_SMOKE_STAGING_URL!.replace(/\/$/, "");
      const get = async (p: string) => {
        const t = Date.now();
        const response = await fetch(`${base}${p}`, { headers: { "x-seltra-test-host": `${slug}.seltra.co` } });
        const body = await response.arrayBuffer();
        return { status: response.status, type: response.headers.get("content-type"), cache: response.headers.get("cache-control"), deployment: response.headers.get("x-seltra-deployment"), bytes: body.byteLength, ms: Date.now() - t };
      };
      const home = await get("/");
      const homeAgain = await get("/");
      const entry = await get(`/${artifact.entry}`);
      const entryAgain = await get(`/${artifact.entry}`);
      const deep = await get("/products/some-item");
      const missing = await get("/assets/does-not-exist-12345678.js");
      report.fetches = { home, homeAgain, entry, entryAgain, deep, missing };
      expect(home).toMatchObject({ status: 200, deployment: deploymentId });
      expect(home.type).toMatch(/text\/html/);
      expect(entry).toMatchObject({ status: 200, deployment: deploymentId, cache: "public, max-age=31536000, immutable" });
      expect(entry.type).toMatch(/javascript/);
      expect(deep.status).toBe(200);
      expect(missing.status).toBe(404);
      report.ok = true;
    } catch (error) {
      report.error = { code: (error as { code?: string }).code, message: (error as Error).message, buildLogTail: (error as { buildLogTail?: string }).buildLogTail };
      report.stages = stages;
      throw error;
    } finally {
      // Leave nothing behind in staging.
      await routes.delete("routes/seltra-smoke-test.json").catch(() => undefined);
      const leftovers = await routes.list(`${artifactKey}/`).catch(() => [] as string[]);
      for (const key of leftovers) await routes.delete(key).catch(() => undefined);
      report.cleanedObjects = leftovers.length;
      report.storedKeys = leftovers.slice(0, 30).map((key) => key.slice(artifactKey.length + 1));
      report.totalMs = Date.now() - started;
      if (process.env.SITE_SMOKE_REPORT) writeFileSync(process.env.SITE_SMOKE_REPORT, JSON.stringify(report, null, 2));
      console.info(JSON.stringify(report, null, 2));
    }
  }, 15 * 60_000);
});
