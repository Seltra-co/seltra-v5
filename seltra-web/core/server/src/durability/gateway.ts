import { CloudflareSandboxProvider, type WorkspaceExecutionProvider } from "../execution_provider.js";
import type { SeltraBackendClient } from "../seltra_backend_client.js";
import type { TenantRuntime } from "../tenant_runtime_supervisor.js";
import { GithubApp } from "./github_app.js";
import { R2Store } from "./r2.js";
import { collectRunEvidence } from "../run_evidence.js";
import {
  Durability,
  type DurabilityBackend,
  type DurabilityTarget,
  type RuntimeApp,
  type SaveOutcome,
} from "./persistence.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type GatewayDurability = {
  /** A fresh sandbox: fill it from the saved repository when there is one. */
  restore(runtime: TenantRuntime): Promise<void>;
  /** A build turn ended: save once (debounced). */
  scheduleSave(runtime: TenantRuntime): void;
  /** Save now and wait (publishing needs the confirmed sha before it deploys). */
  saveNow(runtime: TenantRuntime): Promise<SaveOutcome[]>;
  /** The app's directory inside the sandbox (/workspace/apps/<name>), or undefined when it is not there. */
  appDir(runtime: TenantRuntime, appId: number): Promise<string | undefined>;
  /** First bytes of one top-level file of an app (for example index.html); undefined when it cannot be read. */
  readAppFile(runtime: TenantRuntime, appId: number, file: string, maxBytes?: number): Promise<string | undefined>;
  /**
   * Observe the saved app in its sandbox (run its build, hash its files, check its manifest) and report the
   * evidence for `runId` to the Backend, which will not mark a run completed without it.
   */
  recordRunEvidence(runtime: TenantRuntime, appId: number, runId: string): Promise<{ recorded: boolean; reason?: string }>;
  /** Runs a command in the workspace's sandbox (used for the app's `.seltra/brief.json` copy). */
  exec(runtime: TenantRuntime, argv: string[], options: { cwd: string; timeoutMs: number }): Promise<{ exitCode: number; stdout: string; stderr?: string }>;
};

function backendAdapter(client: SeltraBackendClient): DurabilityBackend {
  return {
    repositoryInfo: (input) => client.repositoryInfo(input),
    repositorySaved: (input) => client.repositorySaved(input),
    pushResult: (input) => client.pushResult(input),
  };
}

/**
 * Build once, keep it durable. Returns undefined (and says why in the log) unless the sandbox
 * provider, the Backend client and the GitHub App settings are all present, so a misconfiguration is
 * visible and never silently drops saves.
 */
export function createGatewayDurability(input: {
  env: NodeJS.ProcessEnv;
  provider: WorkspaceExecutionProvider;
  backend: SeltraBackendClient | undefined;
  /** After a completed save: each app's saved revision and its directory in the sandbox (last-good preview). */
  onSaved?: (runtime: TenantRuntime, saved: Array<{ appId: number; sha: string; appDir: string }>) => void;
}): GatewayDurability | undefined {
  const disabled = (reason: string, extra: Record<string, unknown> = {}) => {
    console.info(JSON.stringify({ event: "durability_disabled", reason, ...extra }));
    return undefined;
  };
  if (input.env.DURABILITY_ENABLED?.trim() === "0") return disabled("DURABILITY_ENABLED=0");
  if (!(input.provider instanceof CloudflareSandboxProvider))
    return disabled("not_sandbox_execution");
  if (!input.backend) return disabled("no_backend_client");
  const github = GithubApp.fromEnv(input.env);
  if (!(github instanceof GithubApp)) return disabled("github_app_not_configured", { missing: github.missing });
  const provider = input.provider;
  const email = input.env.PUBLISH_GIT_AUTHOR_EMAIL?.trim() ?? "";
  const author = {
    name: input.env.PUBLISH_GIT_AUTHOR_NAME?.trim() || "Seltra",
    email: EMAIL.test(email) ? email : "noreply@seltra.co",
  };
  const r2 = R2Store.fromEnv(input.env);
  const client = input.backend;
  if (!(r2 instanceof R2Store))
    console.info(JSON.stringify({ event: "snapshot_disabled", reason: "r2_not_configured", missing: r2.missing }));
  // The runtime each workspace was last saved for, so a save's follow-up hook can reach the right sandbox.
  const savedRuntimes = new Map<string, TenantRuntime>();
  const durability = new Durability({
    ...(input.onSaved
      ? {
          onSaved: (target: DurabilityTarget, saved: Array<SaveOutcome & { app: RuntimeApp }>) => {
            const runtime = savedRuntimes.get(target.workspaceKey);
            if (!runtime) return;
            const apps = saved
              .map((item) => ({ appId: item.appId, sha: item.sha, appDir: `/workspace/apps/${item.app.path.replace(/^\/workspace\/apps\//, "")}` }))
              .filter((item) => /^\/workspace\/apps\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(item.appDir));
            if (apps.length) input.onSaved!(runtime, apps);
          },
        }
      : {}),
    ...(r2 instanceof R2Store
      ? {
          snapshot: {
            store: r2,
            backend: {
              begin: (value) => client.persistenceBegin(value),
              transition: (value) => client.persistenceTransition(value),
              latest: (value) => client.persistenceLatest(value),
            },
          },
        }
      : {}),
    github,
    backend: backendAdapter(input.backend),
    author,
    runFor: (workspaceKey) => (argv, cwd, timeoutMs) =>
      provider.exec(workspaceKey, argv, { cwd, timeoutMs }),
  });

  const targetFor = (runtime: TenantRuntime): DurabilityTarget | undefined => {
    const remote = runtime.remote;
    if (!remote) return undefined;
    savedRuntimes.set(runtime.workspaceKey, runtime);
    const call = async (method: "GET" | "POST", route: string, body?: unknown) => {
      const url = runtime.baseUrl + route;
      const response = await fetch(url, {
        method,
        headers: {
          authorization: "Bearer " + runtime.rpcSecret,
          ...remote.signUrl(method, url),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(30_000),
      });
      const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok)
        throw Object.assign(new Error(`Runtime ${route} failed (${response.status}).`), {
          status: response.status,
        });
      return json;
    };
    return {
      workspaceKey: runtime.workspaceKey,
      userId: runtime.claims.sub,
      listApps: async () => {
        const result = await call("GET", "/internal/apps");
        return Array.isArray(result.apps) ? (result.apps as RuntimeApp[]) : [];
      },
      registerApp: async ({ path, name }) => {
        const result = await call("POST", "/internal/apps/register", { path, name });
        return { appId: Number(result.appId) };
      },
    };
  };

  console.info(JSON.stringify({ event: "durability_ready", org: github.org, snapshots: r2 instanceof R2Store }));
  return {
    restore: async (runtime) => {
      const target = targetFor(runtime);
      if (!target) return;
      const outcome = await durability.restoreIfNeeded(target);
      if (outcome !== "skipped")
        console.info(JSON.stringify({ event: "durability_restore_outcome", workspace: runtime.workspaceKey, outcome }));
    },
    appDir: async (runtime, appId) => {
      const target = targetFor(runtime);
      if (!target) return undefined;
      const app = (await target.listApps()).find((item) => item.id === appId);
      if (!app) return undefined;
      const dir = `/workspace/apps/${app.path.replace(/^\/workspace\/apps\//, "")}`;
      return /^\/workspace\/apps\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(dir) ? dir : undefined;
    },
    readAppFile: async (runtime, appId, file, maxBytes = 32_768) => {
      const target = targetFor(runtime);
      if (!target || !/^[A-Za-z0-9._-]{1,80}$/.test(file)) return undefined;
      const app = (await target.listApps()).find((item) => item.id === appId);
      if (!app) return undefined;
      const dir = `/workspace/apps/${app.path.replace(/^\/workspace\/apps\//, "")}`;
      if (!/^\/workspace\/apps\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(dir)) return undefined;
      const result = await provider.exec(runtime.workspaceKey, ["head", "-c", String(maxBytes), `${dir}/${file}`], { cwd: "/workspace", timeoutMs: 15_000 });
      return result.exitCode === 0 ? result.stdout : undefined;
    },
    recordRunEvidence: async (runtime, appId, runId) => {
      const target = targetFor(runtime);
      if (!target) return { recorded: false, reason: "no_sandbox" };
      const app = (await target.listApps()).find((item) => item.id === appId);
      if (!app) return { recorded: false, reason: "app_not_found" };
      const appDir = `/workspace/apps/${app.path.replace(/^\/workspace\/apps\//, "")}`;
      if (!/^\/workspace\/apps\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(appDir)) return { recorded: false, reason: "app_path_invalid" };
      const startedAt = Date.now();
      const evidence = await collectRunEvidence({
        appDir,
        exec: (argv, options) => provider.exec(runtime.workspaceKey, argv, options),
      });
      let result: { recorded: boolean; reason?: string } | undefined;
      let lastError: unknown;
      for (let attempt = 0; attempt < 3 && !result; attempt += 1) {
        try {
          result = await client.recordRunEvidence({ userId: runtime.claims.sub, workspaceKey: runtime.workspaceKey, runId, coreAppId: appId, ...evidence });
        } catch (error) {
          lastError = error;
          await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        }
      }
      if (!result) throw lastError instanceof Error ? lastError : new Error("Run evidence could not be recorded.");
      console.info(JSON.stringify({
        event: "run_evidence",
        workspace: runtime.workspaceKey,
        run: runId.slice(0, 8),
        recorded: result.recorded,
        buildExit: evidence.build.exitCode,
        buildMs: evidence.build.durationMs,
        manifestVerified: evidence.manifest.verified,
        files: evidence.files.length,
        totalMs: Date.now() - startedAt,
      }));
      return result;
    },
    exec: (runtime, argv, options) => provider.exec(runtime.workspaceKey, argv, options),
    saveNow: async (runtime) => {
      const target = targetFor(runtime);
      if (!target) throw Object.assign(new Error("This workspace has no sandbox to save."), { code: "SOURCE_NOT_SAVED" });
      return durability.saveNow(target);
    },
    scheduleSave: (runtime) => {
      const target = targetFor(runtime);
      if (target) durability.scheduleSave(target);
    },
  };
}
