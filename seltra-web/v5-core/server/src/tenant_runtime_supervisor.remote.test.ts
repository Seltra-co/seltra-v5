import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TenantRuntimeSupervisor } from "./tenant_runtime_supervisor.js";
import type {
  RemoteRuntimeConnection,
  StartRemoteRequest,
  WorkspaceExecutionProvider,
} from "./execution_provider.js";

const claims = {
  sub: "user_1",
  email: "owner@example.test",
  workspaceId: "proj_1",
  coreWorkspaceKey: "0123456789ab",
  storeSlug: "demo",
  plan: "free",
};
const ENGINE_KEY = "sk_seltra_" + "a".repeat(48);

let dataRoot: string;

beforeEach(async () => {
  dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), "v5-supervisor-"));
  // A fresh Response per call: a Response body can be read only once.
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            active: true,
            userId: claims.sub,
            tenantId: claims.workspaceId,
            engineApiKey: ENGINE_KEY,
          }),
          { status: 200 },
        ),
    ),
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await fs.rm(dataRoot, { recursive: true, force: true });
});

function fakeProvider(overrides: Partial<WorkspaceExecutionProvider> = {}) {
  const requests: StartRemoteRequest[] = [];
  const connection: RemoteRuntimeConnection = {
    baseUrl: "https://gw.example.dev/v1/workspaces/0123456789ab/runtime",
    signUrl: (method, url) => ({ "x-sandbox-signature": `${method}:${url}` }),
    previewBaseUrl: (appId) => `https://gw.example.dev/v1/workspaces/0123456789ab/preview/${appId}`,
    sandboxId: "sbx",
    createDurationMs: 5,
  };
  const provider: WorkspaceExecutionProvider = {
    mode: "cloudflare",
    assertReady: async () => {},
    startRemote: async (request) => {
      requests.push(request);
      return connection;
    },
    ...overrides,
  };
  return { provider, requests, connection };
}

function supervisor(
  provider: WorkspaceExecutionProvider,
  env: Record<string, string | undefined> = {},
  extra: Partial<ConstructorParameters<typeof TenantRuntimeSupervisor>[0]> = {},
) {
  return new TenantRuntimeSupervisor({
    root: dataRoot,
    dataRoot,
    gatewayPort: 8080,
    maxActive: 2,
    idleMs: 60_000,
    env: {
      CORE_SERVICE_SECRET: "x".repeat(40),
      NEST_INTERNAL_URL: "http://localhost:3001",
      CORE_PUBLIC_URL: "https://core.example.dev/",
      NODE_ENV: "production",
      AI_MODEL_DEFAULT: "model-a",
      MODEL_API_KEY: "must-not-leave-the-gateway",
      ...env,
    } as NodeJS.ProcessEnv,
    executionProvider: provider,
    ...extra,
  });
}

describe("TenantRuntimeSupervisor with the Cloudflare provider", () => {
  it("allocates a remote runtime without touching the gateway's disk or spawning a process", async () => {
    const { provider, requests, connection } = fakeProvider();
    const sup = supervisor(provider);
    const runtime = await sup.get(claims, "preview_open");
    expect(runtime.remote).toBe(connection);
    expect(runtime.baseUrl).toBe(connection.baseUrl);
    expect(runtime.child.exitCode).toBeNull();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      workspaceKey: claims.coreWorkspaceKey,
      projectId: claims.workspaceId,
      intent: "preview_open",
    });
    // Only the secrets-key file may exist under the data root: no workspace directories.
    const entries = (await fs.readdir(dataRoot)).sort();
    expect(entries).toEqual([".control"]);
    await sup.closeAll();
  });

  it("points the sandbox at the public Core URL and keeps gateway-only secrets out of the runtime env", async () => {
    const { provider, requests } = fakeProvider();
    const sup = supervisor(provider);
    await sup.get(claims);
    const env = requests[0].runtimeEnv;
    expect(env.MODEL_GATEWAY_URL).toBe("https://core.example.dev/v1");
    // localhost:3001 is unreachable from a container.
    expect(env.SELTRA_ENGINE_URL).toBeUndefined();
    expect(env.WORKSPACE_MODEL_TOKEN).toBeTruthy();
    expect(env.RUNTIME_RPC_SECRET).toBeTruthy();
    expect(env.SELTRA_ENGINE_API_KEY).toBe(ENGINE_KEY);
    expect(env.AI_MODEL_DEFAULT).toBe("model-a");
    expect(JSON.stringify(env)).not.toContain("must-not-leave-the-gateway");
    await sup.closeAll();
  });

  it("uses an explicitly configured public engine URL for the sandbox", async () => {
    const { provider, requests } = fakeProvider();
    const sup = supervisor(provider, { SANDBOX_ENGINE_URL: "https://engine.example.dev/v1" });
    await sup.get(claims);
    expect(requests[0].runtimeEnv.SELTRA_ENGINE_URL).toBe("https://engine.example.dev/v1");
    await sup.closeAll();
  });

  it("refuses to start without a public https Core URL", async () => {
    const { provider } = fakeProvider();
    const sup = supervisor(provider, { CORE_PUBLIC_URL: "http://localhost:8080" });
    await expect(sup.get(claims)).rejects.toMatchObject({ code: "CORE_PUBLIC_URL_NOT_CONFIGURED" });
    await sup.closeAll();
  });

  it("reuses the active remote runtime instead of allocating a second sandbox", async () => {
    const { provider, requests } = fakeProvider();
    const sup = supervisor(provider);
    const [a, b] = await Promise.all([sup.get(claims), sup.get(claims)]);
    expect(a).toBe(b);
    expect(requests).toHaveLength(1);
    expect(await sup.get(claims)).toBe(a);
    expect(requests).toHaveLength(1);
    await sup.closeAll();
  });

  it("allocates again only after a revive (the sandbox went to sleep)", async () => {
    const { provider, requests } = fakeProvider();
    const sup = supervisor(provider);
    const first = await sup.get(claims);
    sup.revive(first);
    const second = await sup.get(claims, "user_send");
    expect(second).not.toBe(first);
    expect(requests).toHaveLength(2);
    await sup.closeAll();
  });

  it("surfaces create failures with their gateway status and code, and leaves nothing registered", async () => {
    const { provider } = fakeProvider({
      startRemote: async () => {
        throw Object.assign(new Error("Cloudflare sandbox create failed (429, PROJECT_CREATE_LIMIT)."), {
          status: 429,
          code: "PROJECT_CREATE_LIMIT",
        });
      },
    });
    const sup = supervisor(provider);
    await expect(sup.get(claims)).rejects.toMatchObject({ status: 429, code: "PROJECT_CREATE_LIMIT" });
    await expect(sup.get(claims)).rejects.toMatchObject({ code: "PROJECT_CREATE_LIMIT" });
    await sup.closeAll();
  });

  it("closeAll does not try to stop remote handles", async () => {
    const { provider } = fakeProvider();
    const sup = supervisor(provider);
    await sup.get(claims);
    const started = Date.now();
    await sup.closeAll();
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe("onRemoteReady hook", () => {
  it("runs once when a sandbox is allocated, before the runtime is handed out", async () => {
    const { provider } = fakeProvider();
    const seen: string[] = [];
    const sup = supervisor(provider, {}, {
      onRemoteReady: async (runtime) => {
        seen.push(runtime.workspaceKey);
      },
    });
    const first = await sup.get(claims, "user_send");
    const second = await sup.get(claims, "user_send");
    expect(first).toBe(second);
    expect(seen).toEqual([claims.coreWorkspaceKey]);
    await sup.closeAll();
  });

  it("never blocks the runtime when the hook fails", async () => {
    const { provider } = fakeProvider();
    const sup = supervisor(provider, {}, {
      onRemoteReady: async () => {
        throw new Error("github unavailable");
      },
    });
    const runtime = await sup.get(claims, "user_send");
    expect(runtime.remote).toBeDefined();
    await sup.closeAll();
  });
});
