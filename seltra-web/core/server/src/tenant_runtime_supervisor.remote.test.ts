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

  it("fails fast with MODEL_GATEWAY_UNREACHABLE when the public Core host (tunnel) is down", async () => {
    const { provider, requests } = fakeProvider();
    const tunnelDown = vi.fn(async (input: string | URL | Request) => {
      if (String(input) === "https://core.example.dev/healthz")
        return new Response("error code: 1033", { status: 530 });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const sup = supervisor(provider, {}, { fetchImpl: tunnelDown });
    const failure = sup.get(claims);
    await expect(failure).rejects.toMatchObject({ code: "MODEL_GATEWAY_UNREACHABLE", status: 503 });
    await expect(sup.get(claims)).rejects.toThrow(/HTTP 530 \(Cloudflare error 1033\).*tunnel/);
    // No sandbox is allocated for a run that cannot reach the model.
    expect(requests).toHaveLength(0);
    await sup.closeAll();
  });

  it("re-checks the public host for a running sandbox once the healthy probe expires", async () => {
    const { provider } = fakeProvider();
    let up = true;
    const probe = vi.fn(async () =>
      up ? new Response("{\"ok\":true}", { status: 200 }) : new Response("error code: 1033", { status: 530 }),
    ) as unknown as typeof fetch;
    const now = vi.spyOn(Date, "now");
    const t0 = 1_800_000_000_000;
    now.mockReturnValue(t0);
    const sup = supervisor(provider, {}, { fetchImpl: probe });
    await sup.get(claims);
    up = false;
    // Within the healthy window the cached result is used (no extra latency per request).
    await expect(sup.get(claims)).resolves.toBeTruthy();
    now.mockReturnValue(t0 + 31_000);
    await expect(sup.get(claims)).rejects.toMatchObject({ code: "MODEL_GATEWAY_UNREACHABLE" });
    now.mockRestore();
    await sup.closeAll();
  });

  it("keeps serving the owner after the store subdomain is renamed, but still rejects other identities", async () => {
    const { provider, requests } = fakeProvider();
    const sup = supervisor(provider);
    const first = await sup.get(claims);
    // Renamed before publishing: the slug is a label, not part of the workspace identity.
    const renamed = await sup.get({ ...claims, storeSlug: "demo-renamed" });
    expect(renamed).toBe(first);
    expect(renamed.claims.storeSlug).toBe("demo-renamed");
    expect(requests).toHaveLength(1);
    // A different owner or a different workspace key must still be refused.
    await expect(sup.get({ ...claims, sub: "user_2" })).rejects.toMatchObject({ code: "WORKSPACE_IDENTITY_MISMATCH" });
    await expect(sup.get({ ...claims, coreWorkspaceKey: "ba9876543210" })).rejects.toMatchObject({ code: "WORKSPACE_IDENTITY_MISMATCH" });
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

describe("builder slots", () => {
  const merchant = (n: number) => ({ ...claims, sub: `user_${n}`, workspaceId: `proj_${n}`, coreWorkspaceKey: `00000000000${n}`, storeSlug: `shop-${n}` });
  const minutesAgo = (minutes: number) => Date.now() - minutes * 60_000;
  type Internals = { collectIdle: () => Promise<void>; runtimes: Map<string, unknown> };

  beforeEach(() => {
    // The backend answers for whichever workspace is asked about (the default stub only knows merchant 1).
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (input: unknown) => {
        const workspaceId = decodeURIComponent(String(input).split("/").pop() ?? "");
        const n = workspaceId.replace("proj_", "");
        return new Response(JSON.stringify({ active: true, userId: `user_${n}`, tenantId: workspaceId, engineApiKey: ENGINE_KEY }), { status: 200 });
      }),
    );
  });

  it("gives a new merchant the slot of the workspace idle the longest when every slot is taken", async () => {
    const released: Array<{ workspaceId: string; reason: string }> = [];
    const sup = supervisor(fakeProvider().provider, {}, {
      onRelease: (runtime, reason) => released.push({ workspaceId: runtime.claims.workspaceId, reason }),
    });
    const first = await sup.get(merchant(1));
    const second = await sup.get(merchant(2));
    sup.retain(first);
    sup.retain(second);
    first.touchedAt = minutesAgo(20);
    second.touchedAt = minutesAgo(5);
    const third = await sup.get(merchant(3));
    expect(third.claims.workspaceId).toBe("proj_3");
    expect(released).toEqual([{ workspaceId: "proj_1", reason: "reclaimed" }]);
    expect(sup.running(merchant(1))).toBeUndefined();
    expect(sup.running(merchant(2))).toBe(second);
    await sup.closeAll();
  });

  it("never takes the slot of a workspace that is building or was just used, and says the builder is full", async () => {
    let building = "proj_1";
    const sup = supervisor(fakeProvider().provider, {}, { isBusy: (runtime) => runtime.claims.workspaceId === building });
    const first = await sup.get(merchant(1));
    const second = await sup.get(merchant(2));
    first.touchedAt = minutesAgo(30);
    second.touchedAt = minutesAgo(1);
    await expect(sup.get(merchant(3))).rejects.toMatchObject({ status: 429, code: "WORKSPACE_CAPACITY" });
    building = "";
    await expect(sup.get(merchant(3))).resolves.toMatchObject({ claims: { workspaceId: "proj_3" } });
    await sup.closeAll();
  });

  it("treats a sandbox that called the model recently as building, even between turns", async () => {
    const sup = supervisor(fakeProvider().provider);
    const first = await sup.get(merchant(1));
    const second = await sup.get(merchant(2));
    first.touchedAt = minutesAgo(30);
    second.touchedAt = minutesAgo(30);
    expect(sup.getByModelToken(first.modelToken)).toBe(first);
    expect(sup.getByModelToken(second.modelToken)).toBe(second);
    first.touchedAt = minutesAgo(30);
    second.touchedAt = minutesAgo(30);
    await expect(sup.get(merchant(3))).rejects.toMatchObject({ code: "WORKSPACE_CAPACITY" });
    await sup.closeAll();
  });

  it("releases a tab left open after the connected idle time, but not a busy one, and the merchant can come back", async () => {
    const released: string[] = [];
    let busy = false;
    const sup = supervisor(fakeProvider().provider, {}, {
      idleMs: 30 * 60_000,
      connectedIdleMs: 15 * 60_000,
      isBusy: () => busy,
      onRelease: (runtime) => released.push(runtime.claims.workspaceId),
    });
    const runtime = await sup.get(merchant(1));
    sup.retain(runtime);
    const internals = sup as unknown as Internals;
    runtime.touchedAt = minutesAgo(10);
    await internals.collectIdle();
    expect(released).toEqual([]);
    runtime.touchedAt = minutesAgo(16);
    busy = true;
    await internals.collectIdle();
    expect(released).toEqual([]);
    busy = false;
    await internals.collectIdle();
    expect(released).toEqual(["proj_1"]);
    expect(internals.runtimes.size).toBe(0);
    const again = await sup.get(merchant(1));
    expect(again).not.toBe(runtime);
    expect(again.rpcSecret).toBe(runtime.rpcSecret);
    await sup.closeAll();
  });

  it("does not tell anyone when a workspace with no page open is released", async () => {
    const released: string[] = [];
    const sup = supervisor(fakeProvider().provider, {}, { onRelease: (runtime) => released.push(runtime.claims.workspaceId) });
    const runtime = await sup.get(merchant(1));
    runtime.touchedAt = minutesAgo(2);
    await (sup as unknown as Internals).collectIdle();
    expect(sup.running(merchant(1))).toBeUndefined();
    expect(released).toEqual([]);
    await sup.closeAll();
  });

  it("removes a deleted workspace even mid-build and tells its pages, leaving others alone", async () => {
    const released: Array<{ workspaceId: string; reason: string }> = [];
    const sup = supervisor(fakeProvider().provider, {}, {
      isBusy: () => true,
      onRelease: (runtime, reason) => released.push({ workspaceId: runtime.claims.workspaceId, reason }),
    });
    const first = await sup.get(merchant(1));
    await sup.get(merchant(2));
    sup.retain(first);
    expect(sup.releaseWorkspaces((runtime) => runtime.workspaceKey === first.workspaceKey, "destroyed")).toBe(1);
    expect(released).toEqual([{ workspaceId: "proj_1", reason: "destroyed" }]);
    expect(sup.running(merchant(1))).toBeUndefined();
    expect(sup.running(merchant(2))).toBeDefined();
    await sup.closeAll();
  });

  it("counts a page message as activity", async () => {
    const sup = supervisor(fakeProvider().provider);
    const runtime = await sup.get(merchant(1));
    runtime.touchedAt = minutesAgo(10);
    sup.touch(runtime);
    expect(Date.now() - runtime.touchedAt).toBeLessThan(1000);
    expect(sup.usage()).toEqual({ active: 1, starting: 0, max: 2 });
    await sup.closeAll();
  });
});
