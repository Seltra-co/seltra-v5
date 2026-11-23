import { CloudflareSandboxProvider, type WorkspaceExecutionProvider } from "../execution_provider.js";
import type { SeltraBackendClient } from "../seltra_backend_client.js";
import type { TenantRuntime } from "../tenant_runtime_supervisor.js";
import { GithubApp } from "./github_app.js";
import {
  Durability,
  type DurabilityBackend,
  type DurabilityTarget,
  type RuntimeApp,
} from "./persistence.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type GatewayDurability = {
  /** A fresh sandbox: fill it from the saved repository when there is one. */
  restore(runtime: TenantRuntime): Promise<void>;
  /** A build turn ended: save once (debounced). */
  scheduleSave(runtime: TenantRuntime): void;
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
  const durability = new Durability({
    github,
    backend: backendAdapter(input.backend),
    author,
    runFor: (workspaceKey) => (argv, cwd, timeoutMs) =>
      provider.exec(workspaceKey, argv, { cwd, timeoutMs }),
  });

  const targetFor = (runtime: TenantRuntime): DurabilityTarget | undefined => {
    const remote = runtime.remote;
    if (!remote) return undefined;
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

  console.info(JSON.stringify({ event: "durability_ready", org: github.org }));
  return {
    restore: async (runtime) => {
      const target = targetFor(runtime);
      if (!target) return;
      const outcome = await durability.restoreIfNeeded(target);
      if (outcome !== "skipped")
        console.info(JSON.stringify({ event: "durability_restore_outcome", workspace: runtime.workspaceKey, outcome }));
    },
    scheduleSave: (runtime) => {
      const target = targetFor(runtime);
      if (target) durability.scheduleSave(target);
    },
  };
}
