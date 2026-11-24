import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const serverRequire = createRequire(path.join(root, "server", "package.json"));
const { SignJWT } = await import(
  pathToFileURL(serverRequire.resolve("jose"))
);
const temporaryRoot = await fs.mkdtemp(
  path.join(os.tmpdir(), "seltra-integration-test-"),
);
const clientBundle = path.join(temporaryRoot, "seltra-backend-client.mjs");
const supervisorBundle = path.join(
  temporaryRoot,
  "tenant-runtime-supervisor.mjs",
);
const corsHeadersBundle = path.join(temporaryRoot, "cors-headers.mjs");
await Promise.all([
  build({
    absWorkingDir: root,
    entryPoints: ["server/src/seltra_backend_client.ts"],
    outfile: clientBundle,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
  }),
  build({
    absWorkingDir: root,
    entryPoints: ["server/src/tenant_runtime_supervisor.ts"],
    outfile: supervisorBundle,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
  }),
  build({
    absWorkingDir: root,
    entryPoints: ["server/src/cors_headers.ts"],
    outfile: corsHeadersBundle,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
  }),
]);
const { SeltraBackendClient, SeltraBackendError } = await import(
  pathToFileURL(clientBundle)
);
const { TenantRuntimeError, TenantRuntimeSupervisor } = await import(
  pathToFileURL(supervisorBundle)
);
const { corsHeadersForOrigin } = await import(
  pathToFileURL(corsHeadersBundle)
);

const tokenSecret = "core-token-secret-for-tests-at-least-thirty-two-bytes";
const serviceSecret =
  "core-service-secret-for-tests-at-least-thirty-two-bytes";
const engineApiKey = "sk_seltra_" + "A".repeat(40);
const claims = {
  sub: "user-1",
  email: "user-1@example.test",
  workspaceId: "tenant-1",
  creditWorkspaceId: "credit-tenant-1",
  coreWorkspaceKey: "a1b2c3d4e5f6",
  storeSlug: "tenant-one",
  plan: "pro",
};

test("adds CORS headers only for configured browser origins", () => {
  const allowedOrigins = new Set([
    "http://localhost:8080",
    "http://localhost:3000",
  ]);
  const headers = corsHeadersForOrigin(
    "http://localhost:3000",
    allowedOrigins,
  );
  assert.equal(headers?.["access-control-allow-origin"], "http://localhost:3000");
  assert.match(headers?.["access-control-allow-methods"] ?? "", /\bOPTIONS\b/);
  assert.match(
    headers?.["access-control-allow-headers"] ?? "",
    /\bAuthorization\b/,
  );
  assert.equal(
    corsHeadersForOrigin("https://untrusted.example", allowedOrigins),
    null,
  );
});

async function coreToken(value = claims) {
  return new SignJWT(value)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("seltra-api")
    .setAudience("seltra-core")
    .setSubject(value.sub)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(new TextEncoder().encode(tokenSecret));
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

after(async () => {
  await fs.rm(temporaryRoot, { recursive: true, force: true });
});

test("validates Core JWT identity and coalesces cached entitlement requests", async () => {
  let entitlementRequests = 0;
  const client = new SeltraBackendClient({
    tokenSecret,
    serviceSecret,
    internalUrl: "https://backend.example.test",
    fetchImpl: async (input, init) => {
      assert.equal(
        input,
        "https://backend.example.test/api/v5/internal/core/entitlement/tenant-1",
      );
      assert.equal(init?.headers?.["x-core-service-secret"], serviceSecret);
      entitlementRequests += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return jsonResponse({
        userId: claims.sub,
        coreWorkspaceKey: claims.coreWorkspaceKey,
        storeSlug: claims.storeSlug,
        active: true,
        engineApiKey,
      });
    },
  });

  const token = await coreToken();
  const authenticated = await client.authenticate(token);
  assert.equal(authenticated.workspaceId, claims.workspaceId);
  assert.equal(entitlementRequests, 1);
  assert.equal(
    (await client.assertEntitlement(authenticated)).engineApiKey,
    engineApiKey,
  );
  assert.equal(entitlementRequests, 1);

  let concurrentRequests = 0;
  const concurrentClient = new SeltraBackendClient({
    tokenSecret,
    serviceSecret,
    internalUrl: "https://backend.example.test",
    fetchImpl: async () => {
      concurrentRequests += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return jsonResponse({
        userId: claims.sub,
        coreWorkspaceKey: claims.coreWorkspaceKey,
        storeSlug: claims.storeSlug,
        active: true,
        engineApiKey,
      });
    },
  });
  const concurrent = await Promise.all([
    concurrentClient.assertEntitlement(authenticated),
    concurrentClient.assertEntitlement(authenticated),
  ]);
  assert.equal(concurrent[0].engineApiKey, engineApiKey);
  assert.equal(concurrentRequests, 1);
  await assert.rejects(
    () => client.authenticate(token + "tampered"),
    (error) => error instanceof SeltraBackendError && error.status === 401,
  );
});

test("rejects workspace identity mismatches and propagates reservation failures", async () => {
  const client = new SeltraBackendClient({
    tokenSecret,
    serviceSecret,
    internalUrl: "https://backend.example.test",
    fetchImpl: async (input, init) => {
      if (String(input).endsWith("/entitlement/tenant-1")) {
        return jsonResponse({
          userId: claims.sub,
          coreWorkspaceKey: "ffffffffffff",
          storeSlug: claims.storeSlug,
          active: true,
          engineApiKey,
        });
      }
      assert.equal(String(input).endsWith("/usage/reserve"), true);
      assert.equal(init?.headers?.["x-core-service-secret"], serviceSecret);
      return jsonResponse(
        { code: "INSUFFICIENT_CREDITS", message: "Not enough credits." },
        402,
      );
    },
  });

  await assert.rejects(
    () => client.assertEntitlement(claims),
    (error) => error instanceof SeltraBackendError && error.status === 403,
  );
  await assert.rejects(
    () =>
      client.reserveUsage({
        reservationId: "reservation-1",
        tenantId: claims.workspaceId,
        workspaceId: claims.creditWorkspaceId,
        userId: claims.sub,
        runId: "run-1",
        role: "default",
        maxTokensIn: 100,
        maxTokensOut: 200,
      }),
    (error) =>
      error instanceof SeltraBackendError &&
      error.status === 402 &&
      error.code === "INSUFFICIENT_CREDITS",
  );
});

test("redeems websocket tickets and forwards usage reserve and settlement contracts", async () => {
  const calls = [];
  const client = new SeltraBackendClient({
    tokenSecret,
    serviceSecret,
    internalUrl: "https://backend.example.test",
    fetchImpl: async (input, init) => {
      calls.push({
        url: String(input),
        headers: init?.headers,
        body: init?.body ? JSON.parse(init.body) : undefined,
      });
      if (String(input).endsWith("/ws-ticket/redeem")) {
        return jsonResponse({
          ...claims,
          userId: claims.sub,
          engineApiKey,
        });
      }
      if (String(input).endsWith("/usage/reserve"))
        return jsonResponse({ balance: 900 });
      if (String(input).endsWith("/usage/settle"))
        return jsonResponse({ balance: 875 });
      return jsonResponse({}, 404);
    },
  });

  const redeemed = await client.redeemWsTicket("single-use-ticket");
  assert.equal(redeemed.claims.workspaceId, claims.workspaceId);
  assert.equal(redeemed.engineApiKey, engineApiKey);
  const reservation = {
    reservationId: "reservation-2",
    tenantId: claims.workspaceId,
    workspaceId: claims.creditWorkspaceId,
    userId: claims.sub,
    runId: "run-2",
    role: "reasoning",
    maxTokensIn: 100,
    maxTokensOut: 200,
  };
  assert.deepEqual(await client.reserveUsage(reservation), { balance: 900 });
  assert.deepEqual(
    await client.settleUsage({
      reservationId: reservation.reservationId,
      tenantId: reservation.tenantId,
      workspaceId: reservation.workspaceId,
      userId: reservation.userId,
      role: reservation.role,
      tokensIn: 80,
      tokensOut: 90,
      ok: true,
    }),
    { balance: 875 },
  );
  assert.deepEqual(calls.map((call) => call.url.split("/").at(-1)), [
    "redeem",
    "reserve",
    "settle",
  ]);
  assert.deepEqual(calls[0].body, { ticket: "single-use-ticket" });
  assert.deepEqual(calls[1].body, reservation);
  assert.equal(calls[2].body.tokensIn, 80);
  assert.equal(calls[2].body.tokensOut, 90);
  assert.ok(calls.every((call) => call.headers["x-core-service-secret"] === serviceSecret));
});

test("gateway authenticates Seltra tenants against Backend entitlement", async () => {
  const entitlements = new Map([
    [
      claims.workspaceId,
      {
        userId: claims.sub,
        coreWorkspaceKey: claims.coreWorkspaceKey,
        storeSlug: claims.storeSlug,
        active: true,
        engineApiKey,
      },
    ],
    [
      "tenant-2",
      {
        userId: "user-2",
        coreWorkspaceKey: "0f1e2d3c4b5a",
        storeSlug: "tenant-two",
        active: true,
        engineApiKey,
      },
    ],
  ]);
  const entitlementRequests = new Map();
  const backend = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://backend.test");
    if (request.headers["x-core-service-secret"] !== serviceSecret) {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ code: "UNAUTHORIZED" }));
      return;
    }
    const match = url.pathname.match(
      /^\/api\/v5\/internal\/core\/entitlement\/([^/]+)$/,
    );
    if (request.method === "GET" && match) {
      const tenantId = decodeURIComponent(match[1]);
      entitlementRequests.set(
        tenantId,
        (entitlementRequests.get(tenantId) ?? 0) + 1,
      );
      const entitlement = entitlements.get(tenantId);
      response.writeHead(entitlement ? 200 : 404, {
        "content-type": "application/json",
      });
      response.end(JSON.stringify(entitlement ?? { code: "NOT_FOUND" }));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ code: "NOT_FOUND" }));
  });
  await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const backendPort = backend.address().port;
  const portProbe = createServer();
  await new Promise((resolve) => portProbe.listen(0, "127.0.0.1", resolve));
  const gatewayPort = portProbe.address().port;
  await new Promise((resolve) => portProbe.close(resolve));

  const gateway = spawn(
    process.execPath,
    [path.join(root, "server", "dist", "main.mjs")],
    {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        ...(process.platform === "win32"
          ? {
              WINDIR: process.env.WINDIR,
              TEMP: process.env.TEMP,
              TMP: process.env.TMP,
              USERPROFILE: process.env.USERPROFILE,
              HOMEDRIVE: process.env.HOMEDRIVE,
              HOMEPATH: process.env.HOMEPATH,
              APPDATA: process.env.APPDATA,
              LOCALAPPDATA: process.env.LOCALAPPDATA,
              COMSPEC: process.env.COMSPEC,
              PATHEXT: process.env.PATHEXT,
            }
          : {}),
        NODE_ENV: "production",
        GATEWAY_HOST: "127.0.0.1",
        GATEWAY_PORT: String(gatewayPort),
        GATEWAY_ALLOWED_ORIGINS: `http://127.0.0.1:${gatewayPort}`,
        GATEWAY_JWT_SECRET:
          "gateway-test-secret-with-at-least-thirty-two-bytes",
        GATEWAY_ADMIN_EMAIL: "test@example.local",
        GATEWAY_ADMIN_PASSWORD: "test-password",
        RUNTIME_RPC_URL: "http://127.0.0.1:1",
        RUNTIME_RPC_SECRET: "runtime-test-secret",
        WORKSPACE_MODEL_TOKEN: "test-model-token",
        GATEWAY_WORKSPACE_ID: "gateway-test",
        CORE_TOKEN_SECRET: tokenSecret,
        CORE_SERVICE_SECRET: serviceSecret,
        NEST_INTERNAL_URL: `http://127.0.0.1:${backendPort}`,
        WORKSPACE_ROOT: path.join(temporaryRoot, "gateway-tenant-data"),
        MAX_ACTIVE_WORKSPACES: "2",
        CONTROL_DIR: path.join(temporaryRoot, "gateway-control"),
        WEB_DIST_DIR: path.join(root, "dist-web"),
        PREVIEW_BASE_DOMAIN: "localhost",
        PREVIEW_PUBLIC_SCHEME: "http",
        PREVIEW_PUBLIC_PORT: String(gatewayPort),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let gatewayOutput = "";
  gateway.stdout.on("data", (chunk) => {
    gatewayOutput += chunk.toString();
  });
  gateway.stderr.on("data", (chunk) => {
    gatewayOutput += chunk.toString();
  });
  const base = `http://127.0.0.1:${gatewayPort}`;

  try {
    const deadline = Date.now() + 30_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (gateway.exitCode !== null)
        throw new Error(
          `Seltra gateway exited during startup:\n${gatewayOutput}`,
        );
      try {
        const response = await fetch(base + "/healthz");
        if (response.ok) {
          ready = true;
          break;
        }
      } catch {
        // The gateway is still binding its listener.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, `Seltra gateway did not become ready:\n${gatewayOutput}`);

    const token = await coreToken();
    const response = await fetch(base + "/api/auth/me", {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.user.id, claims.sub);
    assert.equal(body.workspace.workspaceId, claims.workspaceId);
    const cachedResponse = await fetch(base + "/api/auth/me", {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(cachedResponse.status, 200);
    assert.equal(entitlementRequests.get(claims.workspaceId), 1);

    const invalidToken = await fetch(base + "/api/auth/me", {
      headers: { authorization: "Bearer invalid-token" },
    });
    assert.equal(invalidToken.status, 401);
    const mismatchedToken = await coreToken({
      ...claims,
      coreWorkspaceKey: "ffffffffffff",
    });
    const mismatch = await fetch(base + "/api/auth/me", {
      headers: { authorization: `Bearer ${mismatchedToken}` },
    });
    assert.equal(mismatch.status, 403);
    assert.equal(entitlementRequests.get(claims.workspaceId), 2);

    const secondTenant = {
      ...claims,
      sub: "user-2",
      email: "user-2@example.test",
      workspaceId: "tenant-2",
      creditWorkspaceId: "credit-tenant-2",
      coreWorkspaceKey: "0f1e2d3c4b5a",
      storeSlug: "tenant-two",
    };
    const secondResponse = await fetch(base + "/api/auth/me", {
      headers: {
        authorization: `Bearer ${await coreToken(secondTenant)}`,
      },
    });
    assert.equal(secondResponse.status, 200);
    assert.equal(
      (await secondResponse.json()).workspace.workspaceId,
      secondTenant.workspaceId,
    );
    assert.equal(entitlementRequests.get(secondTenant.workspaceId), 1);
  } finally {
    if (gateway.exitCode === null) {
      if (process.platform === "win32") {
        spawnSync("taskkill.exe", ["/PID", String(gateway.pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        });
      } else {
        gateway.kill("SIGTERM");
      }
      await Promise.race([
        once(gateway, "exit"),
        new Promise((resolve) => setTimeout(resolve, 5_000)),
      ]);
    }
    await new Promise((resolve) => backend.close(resolve));
  }
});

test("starts isolated tenant runtimes and enforces active workspace limits", async () => {
  const fakeRoot = path.join(temporaryRoot, "fake-runtime");
  const runtimeEntry = path.join(fakeRoot, "dist", "runtime", "runtime_main.js");
  const nativeHook = path.join(
    fakeRoot,
    "scripts",
    "web",
    "native-require-hook.cjs",
  );
  await Promise.all([
    fs.mkdir(path.dirname(runtimeEntry), { recursive: true }),
    fs.mkdir(path.dirname(nativeHook), { recursive: true }),
  ]);
  await Promise.all([
    fs.writeFile(
      runtimeEntry,
      `const { createServer } = require("node:http");
const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({
    workspaceKey: process.env.DYAD_WORKSPACE_ID,
    userData: process.env.DYAD_USER_DATA,
    apps: process.env.DYAD_APPS_DIR,
    modelToken: process.env.WORKSPACE_MODEL_TOKEN,
    secretsKey: process.env.RUNTIME_SECRETS_KEY
  }));
});
server.listen(Number(process.env.RUNTIME_RPC_PORT), "127.0.0.1");
`,
    ),
    fs.writeFile(nativeHook, ""),
  ]);
  const supervisor = new TenantRuntimeSupervisor({
    root: fakeRoot,
    dataRoot: path.join(temporaryRoot, "tenant-data"),
    gatewayPort: 8080,
    maxActive: 2,
    idleMs: 60_000,
    env: process.env,
  });
  let runtimes = [];
  try {
    const [first, firstAgain] = await Promise.all([
      supervisor.get(claims),
      supervisor.get(claims),
    ]);
    const secondClaims = {
      ...claims,
      sub: "user-2",
      workspaceId: "tenant-2",
      coreWorkspaceKey: "0f1e2d3c4b5a",
      storeSlug: "tenant-two",
    };
    runtimes = [first];
    const second = await supervisor.get(secondClaims);
    runtimes.push(second);
    assert.equal(first, firstAgain);
    assert.notEqual(first.baseUrl, second.baseUrl);
    assert.notEqual(first.rpcSecret, second.rpcSecret);
    assert.notEqual(first.modelToken, second.modelToken);

    const firstRuntime = await (await fetch(first.baseUrl + "/identity")).json();
    const secondRuntime = await (
      await fetch(second.baseUrl + "/identity")
    ).json();
    assert.equal(firstRuntime.workspaceKey, claims.coreWorkspaceKey);
    assert.equal(secondRuntime.workspaceKey, secondClaims.coreWorkspaceKey);
    assert.notEqual(firstRuntime.userData, secondRuntime.userData);
    assert.notEqual(firstRuntime.apps, secondRuntime.apps);
    assert.notEqual(firstRuntime.secretsKey, secondRuntime.secretsKey);
    assert.notEqual(firstRuntime.modelToken, secondRuntime.modelToken);

    await assert.rejects(
      () =>
        supervisor.get({
          ...claims,
          sub: "different-user",
        }),
      (error) =>
        error instanceof TenantRuntimeError && error.status === 403,
    );
    await assert.rejects(
      () =>
        supervisor.get({
          ...claims,
          workspaceId: "tenant-3",
          coreWorkspaceKey: "112233445566",
          storeSlug: "tenant-three",
        }),
      (error) =>
        error instanceof TenantRuntimeError && error.status === 429,
    );
  } finally {
    const exits = runtimes.map((runtime) =>
      runtime.child.exitCode !== null
        ? Promise.resolve()
        : once(runtime.child, "exit"),
    );
    await supervisor.closeAll();
    if (exits.length)
      await Promise.race([
        Promise.all(exits),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Tenant runtimes did not stop.")), 5000),
        ),
      ]);
  }
  await assert.rejects(
    () => supervisor.get(claims),
    (error) =>
      error instanceof TenantRuntimeError &&
      error.code === "RUNTIME_SUPERVISOR_CLOSED",
  );
});
