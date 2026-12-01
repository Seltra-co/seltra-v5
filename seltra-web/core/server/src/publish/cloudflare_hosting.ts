import { createHash, randomBytes } from "node:crypto";
import { CloudflareSandboxProvider, type WorkspaceExecutionProvider } from "../execution_provider.js";
import { GithubApp } from "../durability/github_app.js";
import { R2Store } from "../durability/r2.js";
import { restoreSource } from "../durability/sandbox_git.js";
import type { CloudflareHosting, SiteBuildRequest } from "./orchestrator.js";
import { buildSite, pruneSites, readSiteManifest, SiteBuildError, type SiteArtifact, type SiteWorkspace } from "./site_build.js";

/**
 * Wires Cloudflare hosting from the environment. Returns undefined (and logs why) unless every piece is present:
 * Cloudflare sandbox execution, the sites bucket (R2_BUCKET_SITES, defaulting to the routes bucket), and the GitHub
 * App (for rebuilding an exact revision). Selected with PUBLISH_PROVIDER=cloudflare.
 */
export function createCloudflareHosting(env: NodeJS.ProcessEnv, provider: WorkspaceExecutionProvider): { hosting: CloudflareHosting; workspaceBuilder: (workspaceKey: string, appDir: () => Promise<string | undefined>) => (request: SiteBuildRequest) => Promise<SiteArtifact> } | undefined {
  const disabled = (reason: string, extra: Record<string, unknown> = {}) => {
    console.warn(JSON.stringify({ event: "cloudflare_hosting_disabled", reason, ...extra }));
    return undefined;
  };
  if (!(provider instanceof CloudflareSandboxProvider)) return disabled("not_sandbox_execution");
  const bucket = env.R2_BUCKET_SITES?.trim() || env.R2_BUCKET_ROUTES?.trim();
  if (!bucket) return disabled("sites_bucket_missing");
  const store = R2Store.fromEnv({ ...env, R2_BUCKET_WORKSPACES: bucket, R2_BUCKET_NAME: "" });
  if (!(store instanceof R2Store)) return disabled("r2_not_configured", { missing: store.missing });
  const github = GithubApp.fromEnv(env);
  if (!(github instanceof GithubApp)) return disabled("github_app_not_configured", { missing: github.missing });

  const workspaceFor = (workspaceKey: string): SiteWorkspace => ({
    run: (argv, cwd, timeoutMs) => provider.exec(workspaceKey, argv, { cwd, timeoutMs }),
    writeFiles: (files) => provider.writeFiles(workspaceKey, files),
    readFiles: (paths) => provider.readFiles(workspaceKey, paths),
  });

  const hosting: CloudflareHosting = {
    readManifest: (artifactKey) => readSiteManifest(store, artifactKey),
    prune: (tenantAppId, keep) => pruneSites(store, tenantAppId, keep),

    /**
     * A disposable, isolated sandbox per build: no model or engine credentials, a repository-scoped read-only GitHub
     * token that never touches disk (one-shot git header) and is revoked afterwards, destroyed on every exit path.
     */
    async buildFromRevision(input) {
      const workspaceKey = createHash("sha256").update(`seltra-site-build:${input.deploymentId}`).digest("hex").slice(0, 40);
      const repoName = input.repoFullName.split("/")[1] ?? "";
      let token = "";
      try {
        await input.onStage("sandbox", "Starting a clean build environment.");
        await provider.startRemote({
          workspaceKey,
          projectId: `build-${input.deploymentId}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 128),
          intent: "restore",
          caller: "publish_site_build",
          traceId: input.deploymentId,
          runtimeEnv: {
            NODE_ENV: "production",
            CI: "true",
            DYAD_WEB_RUNTIME: "1",
            DYAD_WEB_RUNTIME_ENTRY: "1",
            DYAD_WORKSPACE_ID: workspaceKey,
            RUNTIME_RPC_SECRET: randomBytes(32).toString("hex"),
            RUNTIME_SECRETS_KEY: randomBytes(32).toString("hex"),
          },
        });
        const workspace = workspaceFor(workspaceKey);
        await input.onStage("source", "Fetching the saved revision.");
        token = await github.installationToken(repoName, "read");
        await restoreSource((argv, cwd, timeoutMs) => workspace.run(argv, cwd, timeoutMs), { repoFullName: input.repoFullName, sha: input.sha, branch: input.branch, destination: "/workspace/apps/site", token });
        await github.revoke(token);
        token = "";
        return await buildSite({ workspace, store, appDir: "/workspace/apps/site", deploymentId: input.deploymentId, artifactKey: input.artifactKey, sourceSha: input.sha, env: input.env, freshInstall: true, onStage: input.onStage });
      } catch (error) {
        if (error instanceof SiteBuildError) throw error;
        throw Object.assign(new Error("The build environment could not be prepared."), { code: (error as { code?: string })?.code ?? "BUILD_ENVIRONMENT_FAILED" });
      } finally {
        if (token) await github.revoke(token);
        await provider.destroyWorkspace(workspaceKey, { caller: "publish_site_build", traceId: input.deploymentId, reason: "destroy" }).catch((error) =>
          console.warn(JSON.stringify({ event: "site_build_sandbox_destroy_failed", deploymentId: input.deploymentId, message: String((error as Error)?.message ?? error).slice(0, 200) })));
      }
    },
  };

  /** Builds inside the merchant's own (already running, already isolated) workspace sandbox. */
  const workspaceBuilder = (workspaceKey: string, appDir: () => Promise<string | undefined>) => async (request: SiteBuildRequest): Promise<SiteArtifact> => {
    const dir = await appDir();
    if (!dir) throw new SiteBuildError("APP_NOT_FOUND", "The app was not found in this workspace.");
    return buildSite({ workspace: workspaceFor(workspaceKey), store, appDir: dir, deploymentId: request.deploymentId, artifactKey: request.artifactKey, sourceSha: request.sourceSha, env: request.env, onStage: request.onStage });
  };

  console.info(JSON.stringify({ event: "cloudflare_hosting_ready", bucket }));
  return { hosting, workspaceBuilder };
}
