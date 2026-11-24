import { spawn } from "node:child_process";
import { createServer, request as httpRequest } from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import net from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const serverRequire = createRequire(path.join(root, "server", "package.json"));
const { SignJWT, jwtVerify } = await import(
  pathToFileURL(serverRequire.resolve("jose"))
);
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "seltra-gateway-test-"));
const providerAttempts = new Map();
const providerBodies = new Map();
let providerMaxTokens;
const provider = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk.toString();
  const parsed = JSON.parse(body);
  const model = parsed.model;
  providerAttempts.set(model, (providerAttempts.get(model) ?? 0) + 1);
  providerBodies.set(model, parsed);
  if (model === "upstream-success" || model === "fallback-success") {
    providerMaxTokens = parsed.max_tokens;
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        model,
        choices: [{ message: { role: "assistant", content: "ok" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    );
    return;
  }
  if (
    model === "upstream-primary" &&
    parsed.messages?.[0]?.content === "simulate-400"
  ) {
    response.writeHead(400, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        errors: [{ code: 5007, message: "No such model or task" }],
      }),
    );
    return;
  }
  if (model === "upstream-primary") {
    response.writeHead(429, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        errors: [{ code: 3040, message: "Capacity temporarily exceeded" }],
      }),
    );
    return;
  }
  if (
    model === "upstream-401" &&
    parsed.messages?.[0]?.content === "simulate-400"
  ) {
    response.writeHead(400, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        errors: [{ code: 5007, message: "No such model or task" }],
      }),
    );
    return;
  }
  const status =
    model === "upstream-401"
      ? 401
      : model === "upstream-400"
        ? 400
        : model === "upstream-404"
          ? 404
          : 429;
  response.writeHead(status, {
    "content-type": "application/json",
    ...(status === 429 ? { "retry-after": "3" } : {}),
  });
  response.end(JSON.stringify({ error: { message: "stub provider response" } }));
});
await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
const providerPort = provider.address().port;
const preview = createServer((request, response) => {
  response.writeHead(200, {
    "content-type": "text/plain",
    "x-frame-options": "SAMEORIGIN",
  });
  response.end(`preview-host:${request.headers.host}`);
});
const previewWebSockets = new WebSocketServer({ noServer: true });
let previewUpgradeHeaders;
preview.on("upgrade", (request, socket, head) => {
  previewUpgradeHeaders = request.headers;
  previewWebSockets.handleUpgrade(request, socket, head, (client) => {
    client.send("preview-ws-ok");
  });
});
await new Promise((resolve) => preview.listen(0, "127.0.0.1", resolve));
const previewPort = preview.address().port;
const runtime = createServer((request, response) => {
  if (request.url === "/internal/preview-target/1") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({ appId: 1, host: "127.0.0.1", port: previewPort }),
    );
    return;
  }
  if (request.url === "/rpc/get-app") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"ok":true,"result":{"id":1}}');
  } else if (request.url === "/rpc/distributed-machine%3Asubscribe") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"ok":true,"result":{"subscribed":true}}');
  } else {
    response.writeHead(404);
    response.end();
  }
});
const runtimeSockets = new WebSocketServer({ noServer: true });
let runtimeClient;
let browserTextReceived;
let rewrittenPreviewResolve;
const rewrittenPreviewPromise = new Promise((resolve) => {
  rewrittenPreviewResolve = resolve;
});
const browserTextPromise = new Promise((resolve) => {
  browserTextReceived = resolve;
});
runtime.on("upgrade", (request, socket, head) => {
  if (request.url !== "/events") return socket.destroy();
  runtimeSockets.handleUpgrade(request, socket, head, (client) => {
    runtimeClient = client;
    client.on("message", (data, isBinary) => {
      browserTextReceived({ data: data.toString(), isBinary });
    });
    client.send(
      JSON.stringify({
        channel: "web:session",
        payload: { id: "runtime-session-test" },
      }),
    );
    client.send(
      JSON.stringify({
        channel: "app-run:state",
        payload: { appId: 1, url: "http://app-1.localhost:42101/" },
      }),
    );
  });
});
await new Promise((resolve) => runtime.listen(0, "127.0.0.1", resolve));
const runtimePort = runtime.address().port;
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const gatewayPort = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const values = {
  NODE_ENV: "production",
  GATEWAY_HOST: "0.0.0.0",
  GATEWAY_PORT: String(gatewayPort),
  GATEWAY_JWT_SECRET: "gateway-test-secret-with-at-least-thirty-two-bytes",
  GATEWAY_ADMIN_EMAIL: "test@example.local",
  GATEWAY_ADMIN_PASSWORD: "test-password",
  RUNTIME_RPC_URL: `http://127.0.0.1:${runtimePort}`,
  RUNTIME_RPC_SECRET: "runtime-test-secret",
  GATEWAY_ALLOWED_ORIGINS: `http://localhost:${gatewayPort}`,
  GATEWAY_PUBLIC_HOSTS: "127.0.0.1,localhost",
  PREVIEW_PUBLIC_SCHEME: "http",
  PREVIEW_PUBLIC_PORT: String(gatewayPort),
  WORKSPACE_MODEL_TOKEN: "test-model-token",
  GATEWAY_WORKSPACE_ID: "gateway-test",
  CONTROL_DIR: path.join(temp, "control"),
  WEB_DIST_DIR: path.join(root, "dist-web"),
  MODEL_BASE_URL: `http://127.0.0.1:${providerPort}/v1`,
  MODEL_API_KEY: "provider-test-key",
  FIGMA_ACCESS_TOKEN: "gateway-test-figma-token",
  MODEL_ACCOUNT_ID: "",
  SELTRA_GATEWAY_TRACE_STARTUP: "1",
  AI_MODEL_DEFAULT: "upstream-primary",
  AI_MODEL_FALLBACKS: "fallback-success",
  AI_MODEL_REASONING: "upstream-404",
  AI_MODEL_FAST: "upstream-429",
  AI_MODEL_IMAGE: "upstream-success",
  AI_MODEL_VISION: "upstream-401",
};
let gateway;
let gatewayOutput = "";
try {
  gateway = spawn(process.execPath, [path.join(root, "server/dist/main.mjs")], {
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
      ...values,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  gateway.stdout.on("data", (chunk) => {
    gatewayOutput += chunk.toString();
  });
  gateway.stderr.on("data", (chunk) => {
    gatewayOutput += chunk.toString();
  });
  const base = `http://127.0.0.1:${gatewayPort}`;
  const previewHost = `app-1.localhost:${gatewayPort}`;
  const requestPreview = (pathname, requestHeaders = {}) =>
    new Promise((resolve, reject) => {
      const request = httpRequest(
        `${base}${pathname}`,
        { headers: { host: previewHost, ...requestHeaders } },
        (response) => {
          const chunks = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("end", () =>
            resolve({
              status: response.statusCode,
              headers: response.headers,
              body: Buffer.concat(chunks).toString(),
            }),
          );
        },
      );
      request.once("error", reject);
      request.end();
    });
  const deadline = Date.now() + 60_000;
  let ready = false;
  let lastHealthCheck = "not attempted";
  while (Date.now() < deadline) {
    if (gateway.exitCode !== null)
      throw new Error("Gateway exited during startup.");
    try {
      const response = await fetch(base + "/healthz");
      lastHealthCheck = `HTTP ${response.status}: ${(await response.text()).slice(0, 256)}`;
      if (response.ok) {
        ready = true;
        break;
      }
    } catch (error) {
      lastHealthCheck = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready)
    throw new Error(
      `Gateway did not become ready within 60 seconds (pid=${gateway.pid ?? "unknown"}, exitCode=${gateway.exitCode ?? "still running"}).\nLast health check: ${lastHealthCheck}\nstdout/stderr tail:\n${gatewayOutput.split(/\r?\n/).slice(-80).join("\n") || "<no child output>"}`,
    );
  const denied = await fetch(base + "/api/rpc/get-app", { method: "POST" });
  if (denied.status !== 401)
    throw new Error(
      `Unauthenticated RPC returned ${denied.status}, expected 401.`,
    );
  const login = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: {
      origin: `http://localhost:${gatewayPort}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      email: "test@example.local",
      password: "test-password",
    }),
  });
  if (login.status !== 200) throw new Error(`Login returned ${login.status}.`);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Login did not issue a session cookie.");
  const unauthenticatedFigma = await fetch(base + "/api/figma/import", {
    method: "POST",
    headers: {
      origin: `http://localhost:${gatewayPort}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      url: "https://www.figma.com/design/AbcD12345/file",
    }),
  });
  if (unauthenticatedFigma.status !== 401)
    throw new Error(
      `Unauthenticated Figma import returned ${unauthenticatedFigma.status}, expected 401.`,
    );
  const invalidFigmaOrigin = await fetch(base + "/api/figma/import", {
    method: "POST",
    headers: {
      cookie,
      origin: `http://localhost:${gatewayPort}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      url: "https://figma.com.evil.test/design/AbcD12345/file",
    }),
  });
  const invalidFigmaBody = await invalidFigmaOrigin.json();
  if (
    invalidFigmaOrigin.status !== 400 ||
    JSON.stringify(invalidFigmaBody).includes("gateway-test-figma-token")
  )
    throw new Error(
      "Figma import must reject non-Figma origins without exposing its credential.",
    );
  const events = new WebSocket(`ws://127.0.0.1:${gatewayPort}/api/events`, {
    headers: { cookie, origin: `http://localhost:${gatewayPort}` },
  });
  let firstFrame;
  let binaryEventResolve;
  const binaryEventPromise = new Promise((resolve) => {
    binaryEventResolve = resolve;
  });
  const sessionPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("No runtime session frame.")),
      5_000,
    );
    events.once("error", reject);
    events.on("message", (raw, isBinary) => {
      firstFrame ??= { raw, isBinary };
      if (isBinary) binaryEventResolve({ raw, isBinary });
      if (isBinary) return;
      const frame = JSON.parse(raw.toString());
      if (frame.channel === "web:session") {
        clearTimeout(timer);
        resolve(frame.payload.id);
      }
      if (frame.channel === "app-run:state") rewrittenPreviewResolve(frame);
    });
  });
  await new Promise((resolve, reject) => {
    events.once("open", resolve);
    events.once("error", reject);
  });
  const sessionId = await sessionPromise;
  if (!firstFrame || firstFrame.isBinary !== false)
    throw new Error("First runtime event frame was not WebSocket text.");
  if (JSON.parse(firstFrame.raw.toString()).channel !== "web:session")
    throw new Error("First text event frame was not web:session.");
  const previewFrame = await Promise.race([
    rewrittenPreviewPromise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("No rewritten preview event.")), 5000),
    ),
  ]);
  const previewUrl = new URL(previewFrame.payload.url);
  if (
    previewUrl.origin !== `http://app-1.localhost:${gatewayPort}` ||
    !previewUrl.searchParams.has("preview_token")
  )
    throw new Error(
      `Preview WebSocket event was not gateway-rewritten: ${previewUrl.origin}`,
    );
  const handoffClaims = await jwtVerify(
    previewUrl.searchParams.get("preview_token"),
    new TextEncoder().encode(values.GATEWAY_JWT_SECRET),
  );
  if (
    handoffClaims.payload.purpose !== "preview" ||
    handoffClaims.payload.exp - handoffClaims.payload.iat !== 300
  )
    throw new Error(
      "Preview handoff token must have the default five-minute TTL.",
    );
  const handoff = await requestPreview(
    `/?preview_token=${encodeURIComponent(previewUrl.searchParams.get("preview_token"))}`,
    { accept: "text/html" },
  );
  const previewSessionSetCookie = handoff.headers["set-cookie"]?.[0];
  const previewSessionCookie = previewSessionSetCookie?.split(";")[0];
  if (
    handoff.status !== 302 ||
    handoff.headers.location !== "/" ||
    !previewSessionSetCookie?.includes("Max-Age=28800") ||
    !previewSessionSetCookie.includes("Path=/") ||
    !previewSessionSetCookie.includes("HttpOnly") ||
    !previewSessionSetCookie.includes("SameSite=Lax") ||
    previewSessionSetCookie.includes("Domain=") ||
    !previewSessionCookie
  )
    throw new Error(
      "Valid preview handoff did not issue a host-only session cookie.",
    );
  const sessionToken = decodeURIComponent(
    previewSessionCookie.slice("seltra_preview=".length),
  );
  const sessionClaims = await jwtVerify(
    sessionToken,
    new TextEncoder().encode(values.GATEWAY_JWT_SECRET),
  );
  if (
    sessionClaims.payload.purpose !== "preview_session" ||
    sessionClaims.payload.exp - sessionClaims.payload.iat !== 28_800
  )
    throw new Error(
      "Preview cookie must contain the eight-hour preview session JWT.",
    );
  const previewWithCookie = await requestPreview("/", {
    cookie: previewSessionCookie,
  });
  if (previewWithCookie.status !== 200)
    throw new Error(
      `Preview session cookie returned ${previewWithCookie.status}, expected 200.`,
    );
  const nowSeconds = Math.floor(Date.now() / 1000);
  const expiredHandoff = await new SignJWT({
    workspaceId: "gateway-test",
    label: "app-1",
    purpose: "preview",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(nowSeconds - 60)
    .setExpirationTime(nowSeconds - 1)
    .sign(new TextEncoder().encode(values.GATEWAY_JWT_SECRET));
  const expiredQueryWithSession = await requestPreview(
    `/?preview_token=${encodeURIComponent(expiredHandoff)}`,
    { cookie: previewSessionCookie },
  );
  if (expiredQueryWithSession.status !== 200)
    throw new Error(
      "Expired query token did not fall back to the valid preview-session cookie.",
    );
  const sessionQueryOnly = await requestPreview(
    `/?preview_token=${encodeURIComponent(sessionToken)}`,
  );
  if (
    sessionQueryOnly.status !== 401 ||
    sessionQueryOnly.headers["x-frame-options"] !== undefined ||
    !sessionQueryOnly.headers["content-security-policy"]?.includes(
      "frame-ancestors 'self' http://localhost:",
    ) ||
    sessionQueryOnly.headers["cache-control"] !== "no-store" ||
    !JSON.parse(sessionQueryOnly.body).error
  )
    throw new Error(
      "Preview-session JWT in query was accepted or had unsafe 401 headers.",
    );
  const navigation401 = await requestPreview("/", {
    accept: "text/html",
  });
  if (
    navigation401.status !== 401 ||
    navigation401.headers["x-frame-options"] !== undefined ||
    !navigation401.headers["content-security-policy"]?.includes(
      "frame-ancestors 'self' http://localhost:",
    ) ||
    navigation401.headers["cache-control"] !== "no-store" ||
    !navigation401.body.includes(
      'parent.postMessage({"type":"seltra:preview-auth-expired","label":"app-1"}',
    )
  )
    throw new Error(
      "Preview navigation 401 did not return the embeddable auth-expired page.",
    );
  const refreshSoonToken = await new SignJWT({
    workspaceId: "gateway-test",
    label: "app-1",
    purpose: "preview_session",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(nowSeconds)
    .setExpirationTime(nowSeconds + 100)
    .sign(new TextEncoder().encode(values.GATEWAY_JWT_SECRET));
  const refreshedSession = await requestPreview("/", {
    cookie: `seltra_preview=${encodeURIComponent(refreshSoonToken)}`,
  });
  if (
    refreshedSession.status !== 200 ||
    !refreshedSession.headers["set-cookie"]?.some((value) =>
      value.includes("Max-Age=28800"),
    )
  )
    throw new Error(
      "Preview session nearing expiry was not refreshed on the proxied response.",
    );
  runtimeClient.send(Buffer.from([0, 1, 2]), { binary: true });
  const binaryFrame = await Promise.race([
    binaryEventPromise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("No binary event frame.")), 5000),
    ),
  ]);
  if (binaryFrame.isBinary !== true)
    throw new Error("Runtime binary frame was not preserved as binary.");
  events.send("browser-text-frame");
  const browserText = await browserTextPromise;
  if (browserText.isBinary || browserText.data !== "browser-text-frame")
    throw new Error("Browser text frame was not preserved as text.");
  const headers = {
    cookie,
    origin: `http://localhost:${gatewayPort}`,
    "x-runtime-session": String(sessionId),
    "content-type": "application/json",
  };
  const wrongSession = await fetch(base + "/api/rpc/get-app", {
    method: "POST",
    headers: { ...headers, "x-runtime-session": "wrong" },
    body: '{"args":[]}',
  });
  if (wrongSession.status !== 403)
    throw new Error(
      `Wrong runtime session returned ${wrongSession.status}, expected 403.`,
    );
  const previewSocketMessage = new Promise((resolve, reject) => {
    const previewSocket = new WebSocket(
      `ws://127.0.0.1:${gatewayPort}/?hmr=1`,
      {
        headers: {
          host: `app-1.localhost:${gatewayPort}`,
          origin: `http://app-1.localhost:${gatewayPort}`,
          cookie: previewSessionCookie,
        },
      },
    );
    previewSocket.once("message", (message) => {
      previewSocket.close();
      resolve(message.toString());
    });
    previewSocket.once("error", reject);
  });
  if ((await previewSocketMessage) !== "preview-ws-ok")
    throw new Error(
      "Preview WebSocket did not reach the registered app proxy.",
    );
  if (
    previewUpgradeHeaders?.host !== `app-1.localhost:${previewPort}` ||
    previewUpgradeHeaders?.origin !== `http://app-1.localhost:${previewPort}`
  )
    throw new Error(
      "Preview WebSocket did not use the server-owned internal origin.",
    );
  const disabled = await fetch(base + "/api/rpc/release-notes", {
    method: "POST",
    headers,
    body: '{"args":[]}',
  });
  if (disabled.status !== 403)
    throw new Error(`Disabled IPC returned ${disabled.status}, expected 403.`);
  const ok = await fetch(base + "/api/rpc/get-app", {
    method: "POST",
    headers,
    body: '{"args":[1]}',
  });
  if (ok.status !== 200 || !(await ok.json()).ok)
    throw new Error("Allowed RPC did not proxy successfully.");
  const planHandoff = await fetch(
    base + "/api/rpc/distributed-machine%3Asubscribe",
    {
      method: "POST",
      headers,
      body: JSON.stringify({ args: [{ machineId: "plan_handoff" }] }),
    },
  );
  if (planHandoff.status !== 200 || !(await planHandoff.json()).ok)
    throw new Error(
      `plan_handoff subscribe returned ${planHandoff.status}, expected 200.`,
    );
  const previewResponse = await requestPreview("/", {
    cookie: previewSessionCookie,
  });
  if (
    previewResponse.status !== 200 ||
    previewResponse.body !== `preview-host:app-1.localhost:${previewPort}` ||
    previewResponse.headers["x-frame-options"] !== undefined
  )
    throw new Error(
      `Preview proxy mismatch: status=${previewResponse.status}, body=${previewResponse.body}, x-frame-options=${previewResponse.headers["x-frame-options"]}`,
    );
  const requestModel = async (model, runId, content = "test", maxTokens) => {
    const result = await fetch(base + "/v1/chat/completions", {
      method: "POST",
      headers: {
        authorization: "Bearer test-model-token",
        "content-type": "application/json",
        "x-seltra-run-id": runId,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content }],
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
      }),
    });
    return { status: result.status, body: await result.json() };
  };
  const unauthorized = await requestModel("seltra-vision", "status-401");
  if (
    unauthorized.status !== 401 ||
    !unauthorized.body.error.message.includes("Model key rejected") ||
    providerAttempts.get("upstream-401") !== 1
  )
    throw new Error("Provider 401 must be readable and must not retry.");
  const missing = await requestModel("seltra-planner", "status-404");
  if (
    missing.status !== 404 ||
    !missing.body.error.message.includes("Model not found: upstream-404") ||
    providerAttempts.get("upstream-404") !== 1
  )
    throw new Error("Provider 404 must identify the model and must not retry.");
  const fallbackAfterCapacity = await requestModel(
    "seltra-builder",
    "fallback-429",
    "simulate-429",
  );
  if (
    fallbackAfterCapacity.status !== 200 ||
    fallbackAfterCapacity.body.model !== "fallback-success" ||
    providerAttempts.get("upstream-primary") !== 1 ||
    providerAttempts.get("fallback-success") !== 1 ||
    providerBodies.get("fallback-success")?.max_tokens > 8_192
  )
    throw new Error(
      "Builder should fail over once on provider capacity errors with a bounded fallback output.",
    );
  const fallbackAfterModelRejection = await requestModel(
    "seltra-builder",
    "fallback-400",
    "simulate-400",
  );
  if (
    fallbackAfterModelRejection.status !== 200 ||
    fallbackAfterModelRejection.body.model !== "fallback-success" ||
    providerAttempts.get("fallback-success") !== 2
  )
    throw new Error("Builder should fail over when a model rejects its request.");
  const badModel = await requestModel(
    "seltra-vision",
    "status-400",
    "simulate-400",
  );
  if (
    badModel.status !== 400 ||
    !badModel.body.error.message.includes("Cloudflare 5007") ||
    !badModel.body.error.message.includes("No such model or task")
  )
    throw new Error(
      "Provider 400 should retain its structured Cloudflare error code and message.",
    );
  const rateLimited = await requestModel("seltra-fast", "status-429");
  if (
    rateLimited.status !== 429 ||
    !rateLimited.body.error.message.includes("Rate limited, retry in 3s") ||
    providerAttempts.get("upstream-429") !== 3
  )
    throw new Error(
      "Provider 429 must surface retry guidance after bounded retries.",
    );
  const clamped = await requestModel(
    "seltra-image",
    "context-clamp",
    "x".repeat(246_000),
    16_384,
  );
  if (
    clamped.status !== 200 ||
    typeof providerMaxTokens !== "number" ||
    providerMaxTokens >= 16_384 ||
    providerMaxTokens <= 0
  )
    throw new Error(
      `Gateway did not clamp max_tokens to the remaining context (${providerMaxTokens}).`,
    );
  const tooLong = await requestModel(
    "seltra-image",
    "context-too-long",
    "x".repeat(270_000),
    100,
  );
  if (
    tooLong.status !== 400 ||
    tooLong.body.error.code !== "PROMPT_TOO_LONG" ||
    !tooLong.body.error.message.includes("Prompt too long for Seltra image")
  )
    throw new Error("Oversized prompts need a readable Seltra context error.");
  events.close();
  console.log(
    "Gateway integration PASS: local auth, preview handoff/session renewal and 401 framing, HTTP/WebSocket proxy, app-run preview rewriting, channel policy, WebSocket frame preservation, and provider error handling.",
  );
} finally {
  if (
    gateway?.exitCode !== null &&
    gateway?.exitCode !== undefined &&
    gateway.exitCode !== 0
  )
    process.stderr.write(gatewayOutput);
  if (gateway && gateway.exitCode === null) {
    if (process.platform === "win32") {
      const { spawnSync } = await import("node:child_process");
      spawnSync("taskkill.exe", ["/PID", String(gateway.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else gateway.kill("SIGTERM");
  }
  await new Promise((resolve) => runtime.close(resolve));
  await new Promise((resolve) => preview.close(resolve));
  previewWebSockets.close();
  await new Promise((resolve) => provider.close(resolve));
  await fs.rm(temp, { recursive: true, force: true });
}
