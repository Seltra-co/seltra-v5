import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  CloudflareSandboxProvider,
  SANDBOX_RUNTIME_ENV_NAMES,
  createExecutionProvider,
  sandboxRuntimeEnvironment,
} from "./execution_provider.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const SECRET = "s".repeat(40);
const KEY = "0123456789ab";

function provider(
  fetchImpl: typeof fetch,
  now = () => 1_700_000_000_000,
): CloudflareSandboxProvider {
  return new CloudflareSandboxProvider({
    gatewayUrl: "https://gateway.example.workers.dev/",
    signingSecret: SECRET,
    fetchImpl,
    now,
  });
}

const okCreate = () =>
  new Response(JSON.stringify({ sandboxId: "sbx_1", ready: true }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("sandbox gateway signing", () => {
  it("is accepted by the Worker's own verifier (method + path + query + one-time nonce)", async () => {
    // The Worker's plain-ESM verifier has no type declarations.
    // @ts-expect-error TS7016
    const worker = (await import("../../edge/sandbox-gateway/auth.mjs")) as {
      verifyRequest: (
        secret: string,
        request: Request,
        body: Uint8Array,
        now: number,
      ) => Promise<{ ok: boolean }>;
    };
    const { verifyRequest } = worker;
    const now = 1_700_000_000_000;
    const p = provider(vi.fn(), () => now);
    const url = `https://gateway.example.workers.dev/v1/workspaces/${KEY}/runtime/rpc/chat?x=1`;
    const headers = p.signUrl("POST", url);
    const request = new Request(url, { method: "POST", headers });
    expect((await verifyRequest(SECRET, request, new Uint8Array(), now)).ok).toBe(true);
    // Any change to method, path or query invalidates the signature.
    for (const changed of [
      new Request(url, { method: "GET", headers }),
      new Request(url.replace("rpc/chat", "rpc/other"), { method: "POST", headers }),
      new Request(url + "&y=2", { method: "POST", headers }),
    ])
      expect((await verifyRequest(SECRET, changed, new Uint8Array(), now)).ok).toBe(false);
    // A stale timestamp is rejected.
    expect((await verifyRequest(SECRET, request, new Uint8Array(), now + 120_000)).ok).toBe(false);
  });

  it("never signs for another origin", () => {
    const p = provider(vi.fn());
    expect(() => p.signUrl("GET", "https://evil.example.com/v1/workspaces")).toThrow(
      /different origin/,
    );
  });

  it("uses a fresh nonce every time", () => {
    const p = provider(vi.fn());
    const a = p.signRequest("GET", "/v1/workspaces");
    const b = p.signRequest("GET", "/v1/workspaces");
    expect(a["x-sandbox-nonce"]).not.toBe(b["x-sandbox-nonce"]);
  });
});

describe("readiness", () => {
  it("requires a gateway URL and a long signing secret", async () => {
    await expect(
      new CloudflareSandboxProvider({ gatewayUrl: "", signingSecret: SECRET }).assertReady(),
    ).rejects.toThrow(/SANDBOX_GATEWAY_URL/);
    await expect(
      new CloudflareSandboxProvider({
        gatewayUrl: "https://g.example.dev",
        signingSecret: "short",
      }).assertReady(),
    ).rejects.toThrow(/SIGNING_SECRET/);
    await expect(
      new CloudflareSandboxProvider({
        gatewayUrl: "http://g.example.dev",
        signingSecret: SECRET,
      }).assertReady(),
    ).rejects.toThrow(/https/);
  });

  it("fails clearly when the gateway is down or unhealthy", async () => {
    await expect(
      provider(vi.fn().mockRejectedValue(new Error("boom"))).assertReady(),
    ).rejects.toThrow(/unreachable/);
    await expect(
      provider(vi.fn().mockResolvedValue(new Response("", { status: 500 }))).assertReady(),
    ).rejects.toThrow(/health check failed \(500\)/);
    await expect(
      provider(vi.fn().mockResolvedValue(new Response("{}", { status: 200 }))).assertReady(),
    ).resolves.toBeUndefined();
  });
});

describe("startRemote", () => {
  const request = {
    workspaceKey: KEY,
    projectId: "proj_1",
    intent: "user_send" as const,
    caller: "test",
    traceId: "11111111-1111-1111-1111-111111111111",
    runtimeEnv: {
      NODE_ENV: "production",
      DYAD_WORKSPACE_ID: "other",
      DYAD_USER_DATA: "C:\\Users\\me\\data",
      RUNTIME_RPC_HOST: "127.0.0.1",
      RUNTIME_RPC_PORT: "50555",
      RUNTIME_RPC_SECRET: "rpc",
      WORKSPACE_MODEL_TOKEN: "model-token",
      MODEL_GATEWAY_URL: "https://core.example.dev/v1",
      // Secrets the sandbox must never receive:
      MODEL_API_KEY: "provider-key",
      DATABASE_URL: "postgres://user:pw@host/db",
      CORE_SERVICE_SECRET: "service-secret",
      SANDBOX_GATEWAY_SIGNING_SECRET: SECRET,
      GITHUB_APP_PRIVATE_KEY: "pem",
    },
  };

  it("posts a signed create with only allowed env, container paths and the stable workspace key", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okCreate());
    const connection = await provider(fetchImpl as unknown as typeof fetch).startRemote(request);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://gateway.example.workers.dev/v1/workspaces/${KEY}/create`);
    const headers = init.headers as Record<string, string>;
    expect(headers["x-sandbox-signature"]).toMatch(/^[a-f0-9]{64}$/);
    expect(headers["x-seltra-caller"]).toBe("test");
    expect(headers["x-seltra-run-id"]).toBe(request.traceId);
    const body = JSON.parse(init.body as string) as {
      workspaceKey: string;
      projectId: string;
      intent: string;
      env: Record<string, string>;
    };
    expect(body).toMatchObject({ workspaceKey: KEY, projectId: "proj_1", intent: "user_send" });
    expect(body.env.DYAD_WORKSPACE_ID).toBe(KEY);
    expect(body.env.DYAD_USER_DATA).toBe("/workspace/userData");
    expect(body.env.DYAD_APPS_DIR).toBe("/workspace/apps");
    expect(body.env.RUNTIME_RPC_HOST).toBe("0.0.0.0");
    expect(body.env.RUNTIME_RPC_PORT).toBe("8787");
    expect(body.env.MODEL_GATEWAY_URL).toBe("https://core.example.dev/v1");
    for (const secret of ["MODEL_API_KEY", "DATABASE_URL", "CORE_SERVICE_SECRET", "SANDBOX_GATEWAY_SIGNING_SECRET", "GITHUB_APP_PRIVATE_KEY"])
      expect(body.env).not.toHaveProperty(secret);
    expect(JSON.stringify(body)).not.toContain(SECRET);
    expect(connection.baseUrl).toBe(`https://gateway.example.workers.dev/v1/workspaces/${KEY}/runtime`);
    expect(connection.previewBaseUrl(3)).toBe(`https://gateway.example.workers.dev/v1/workspaces/${KEY}/preview/3`);
    expect(connection.sandboxId).toBe("sbx_1");
  });

  it("accepts a ready sandbox whose id the deployed Worker serialized as {}", async () => {
    // Worker builds before the `await sandboxId(...)` fix answer exactly this body.
    const legacy = new Response(JSON.stringify({ sandboxId: {}, ready: true }), { status: 200 });
    const connection = await provider(
      vi.fn().mockResolvedValue(legacy) as unknown as typeof fetch,
    ).startRemote(request);
    const { createHash } = await import("node:crypto");
    expect(connection.sandboxId).toBe(createHash("sha256").update(KEY).digest("hex"));
  });

  it("maps gateway failures to explicit codes instead of success", async () => {
    const limited = new Response(JSON.stringify({ code: "PROJECT_CREATE_LIMIT" }), { status: 429 });
    await expect(
      provider(vi.fn().mockResolvedValue(limited) as unknown as typeof fetch).startRemote(request),
    ).rejects.toMatchObject({ status: 429, code: "PROJECT_CREATE_LIMIT" });
    const failed = new Response(JSON.stringify({ code: "RUNTIME_CRASHED" }), { status: 503 });
    await expect(
      provider(vi.fn().mockResolvedValue(failed) as unknown as typeof fetch).startRemote(request),
    ).rejects.toMatchObject({ status: 503, code: "RUNTIME_CRASHED" });
    await expect(
      provider(
        vi.fn().mockResolvedValue(new Response("{}", { status: 200 })) as unknown as typeof fetch,
      ).startRemote(request),
    ).rejects.toMatchObject({ code: "SANDBOX_CREATE_INVALID" });
  });

  it("rejects bad identities before any network call", async () => {
    const fetchImpl = vi.fn();
    const p = provider(fetchImpl as unknown as typeof fetch);
    await expect(p.startRemote({ ...request, workspaceKey: "../etc" })).rejects.toMatchObject({ status: 403 });
    await expect(p.startRemote({ ...request, projectId: "a b" })).rejects.toMatchObject({ status: 403 });
    await expect(p.startRemote({ ...request, intent: "anything" as never })).rejects.toMatchObject({ status: 403 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("destroy, list and stats", () => {
  it("retries destroy with a named reason and gives up loudly", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 502 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    await provider(fetchImpl as unknown as typeof fetch).destroyWorkspace(KEY, { reason: "delete" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const init = fetchImpl.mock.calls[1][1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-sandbox-destroy-reason"]).toBe("delete");
    const failing = vi.fn().mockResolvedValue(new Response("", { status: 500 }));
    await expect(
      provider(failing as unknown as typeof fetch).destroyWorkspace(KEY),
    ).rejects.toThrow(/destroy failed \(500\)/);
    expect(failing).toHaveBeenCalledTimes(3);
  });

  it("lists only well-formed workspaces", async () => {
    const body = {
      workspaces: [
        { workspaceKey: KEY, createdAt: 1, lastSeenAt: 2 },
        { workspaceKey: "bad key", createdAt: 1, lastSeenAt: 2 },
        { workspaceKey: KEY, createdAt: "x", lastSeenAt: 2 },
      ],
    };
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    expect(await provider(fetchImpl as unknown as typeof fetch).listWorkspaces()).toEqual([
      { workspaceKey: KEY, createdAt: 1, lastSeenAt: 2 },
    ]);
  });

  it("records per-route count, failures, median and max without leaking the workspace key", async () => {
    let clock = 0;
    const timed = new CloudflareSandboxProvider({
      gatewayUrl: "https://gateway.example.workers.dev",
      signingSecret: SECRET,
      fetchImpl: (async () => {
        clock += 10;
        return new Response(JSON.stringify({ workspaces: [] }), { status: 200 });
      }) as unknown as typeof fetch,
      now: () => clock,
    });
    await timed.listWorkspaces();
    await timed.listWorkspaces();
    const stats = timed.stats();
    expect(Object.keys(stats)).toEqual(["GET /v1/workspaces"]);
    expect(stats["GET /v1/workspaces"]).toMatchObject({ count: 2, failures: 0, medianMs: 10, maxMs: 10 });
  });
});

describe("environment contract", () => {
  it("keeps the provider allowlist identical to the Worker's allowlist", () => {
    const source = readFileSync(
      path.resolve(here, "../../edge/sandbox-gateway/src/index.js"),
      "utf8",
    );
    const block = source.slice(
      source.indexOf("const ALLOWED_RUNTIME_ENV = new Set(["),
      source.indexOf("]);", source.indexOf("const ALLOWED_RUNTIME_ENV")),
    );
    const worker = [...block.matchAll(/"([A-Z0-9_]+)"/g)].map((match) => match[1]).sort();
    expect(worker).toEqual([...SANDBOX_RUNTIME_ENV_NAMES].sort());
  });

  it("never allows credentials that only the gateway needs", () => {
    for (const name of SANDBOX_RUNTIME_ENV_NAMES)
      expect(name).not.toMatch(/^(MODEL_API_KEY|MODEL_ACCOUNT_ID|DATABASE_URL|CORE_.*SECRET|CORE_TOKEN_SECRET|GITHUB_|VERCEL_|R2_|SANDBOX_GATEWAY_SIGNING_SECRET)/);
  });

  it("drops empty values and rewrites paths to the container layout", () => {
    const env = sandboxRuntimeEnvironment({
      NODE_ENV: "production",
      AI_MODEL_DEFAULT: "m",
      SELTRA_ENGINE_URL: "",
      MODEL_API_KEY: "x",
    });
    expect(env).not.toHaveProperty("SELTRA_ENGINE_URL");
    expect(env).not.toHaveProperty("MODEL_API_KEY");
    expect(env.DYAD_TMP_DIR).toBe("/workspace/tmp");
  });
});

describe("createExecutionProvider", () => {
  it("defaults to the host (disk) provider and rejects unknown modes", () => {
    expect(createExecutionProvider({} as NodeJS.ProcessEnv).mode).toBe("host");
    expect(createExecutionProvider({ EXECUTION_PROVIDER: "cloudflare" } as NodeJS.ProcessEnv).mode).toBe("cloudflare");
    expect(() => createExecutionProvider({ EXECUTION_PROVIDER: "docker" } as NodeJS.ProcessEnv)).toThrow(/host or cloudflare/);
  });
});

describe("sandbox exec", () => {
  it("posts a signed argv and cwd to the exec route and returns the result", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ exitCode: 0, stdout: "hi\n", stderr: "" }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await provider(fetchImpl).exec(KEY, ["echo", "hi"], { cwd: "/workspace/apps/x" });
    expect(result).toEqual({ exitCode: 0, stdout: "hi\n", stderr: "" });
    expect(calls[0].url).toBe(`https://gateway.example.workers.dev/v1/workspaces/${KEY}/exec`);
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ argv: ["echo", "hi"], cwd: "/workspace/apps/x" });
    expect((calls[0].init.headers as Record<string, string>)["x-sandbox-signature"]).toBeTruthy();
  });

  it("refuses a bad workspace key or a working directory outside /workspace without calling out", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    await expect(provider(fetchImpl).exec("../x", ["ls"])).rejects.toMatchObject({ code: "WORKSPACE_FORBIDDEN" });
    await expect(provider(fetchImpl).exec(KEY, ["ls"], { cwd: "/etc" })).rejects.toMatchObject({ code: "WORKSPACE_FORBIDDEN" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("turns a failed exec call into an explicit error instead of an empty success", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 409 })) as unknown as typeof fetch;
    await expect(provider(fetchImpl).exec(KEY, ["ls"])).rejects.toMatchObject({ code: "SANDBOX_EXEC_FAILED" });
  });

  it("reports a missing exit code as failure, never as success", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ stdout: "x" }), { status: 200 })) as unknown as typeof fetch;
    expect((await provider(fetchImpl).exec(KEY, ["ls"])).exitCode).toBe(-1);
  });
});
