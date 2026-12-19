//server/src/main.ts
import { RunBudgetError, RunBudgets, type Ticket } from "./run_budget.js";
import { classifyDispatch } from "./dispatch_preflight.js";
import "reflect-metadata";
import {
  createHash,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { fileURLToPath } from "node:url";
import { NestFactory } from "@nestjs/core";
import { WebSocket, WebSocketServer } from "ws";
import httpProxy from "http-proxy";
import { SignJWT, jwtVerify } from "jose";
import { GatewayModule } from "./app.module.js";
import { loadConfig, type GatewayConfig } from "./config.js";
import { corsHeadersForOrigin } from "./cors_headers.js";
import {
  FileControlStore,
  type ControlStore,
  type UsageEvent,
} from "./control_store.js";
import {
  CircuitOpenError,
  createBreakerRegistry,
} from "./resilience/circuit_breaker.js";
import { isWebChannelAllowed } from "../../src/web/channel_policy.js";
import { rewritePreviewUrls } from "../../src/web/preview_urls.js";
import { renderLoginPage } from "./login_page.js";
import { observeRequest, startGatewayObservability } from "./observability.js";
import {
  ChatRateLimiter,
  ProviderSpendGuard,
  affordableFallbacks,
  callCostUsd,
  estimatePromptTokens,
  messagesForProvider,
  acceptsImages,
  hasImageInput,
  modelInfo,
  parseModelRef,
  type ProviderId,
} from "./model_catalog.js";
import { ModelBalancer, parsePool, type PoolMember } from "./model_balancer.js";
import { ModelQueue, QueueTimeoutError } from "./model_queue.js";
import { rollBudgetDay, workspaceDailyTokenCap } from "./budget_day.js";
import { usageReport, usageReportHtml } from "./usage_report.js";
import { UploadQuota, measureAttachments } from "./upload_quota.js";
import { CHAT_MESSAGE_MAX_CHARS, latestUserText, prepareMessages } from "./prompt_hygiene.js";
import {
  FIGMA_RECONNECT_MESSAGE,
  downloadFigmaPreview,
  type FigmaCredential,
  parseFigmaFileUrl,
  retrieveFigmaReference,
} from "../../src/web/figma_reference.js";
import {
  SeltraBackendClient,
  SeltraBackendError,
  type SeltraSessionClaims,
} from "./seltra_backend_client.js";
import {
  TenantRuntimeError,
  TenantRuntimeSupervisor,
  WORKSPACE_IDLE_CLOSE_CODE,
  type TenantRuntime,
} from "./tenant_runtime_supervisor.js";
import {
  CloudflareSandboxProvider,
  createExecutionProvider,
  type ExecutionIntent,
} from "./execution_provider.js";
import {
  PreviewProbeError,
  probeRegisteredPreview,
  probeRemotePreview,
} from "./preview_probe.js";
import { createGatewayDurability } from "./durability/gateway.js";
import { PublishOrchestrator, PublishFailure } from "./publish/orchestrator.js";
import { R2Store } from "./durability/r2.js";
import { VercelPublisher, VercelApiError } from "./publish/vercel.js";
import { createCloudflareHosting } from "./publish/cloudflare_hosting.js";
import { SiteBuildError, buildSite, publicBuildEnv } from "./publish/site_build.js";
import { LastGoodPreviews, lastGoodLabel, parseLastGoodLabel } from "./durability/last_good_preview.js";
import { SNAPSHOT_SCRIPT } from "./durability/sandbox_git.js";
import { parseAppearance } from "./publish/appearance.js";
import { BriefGateway, sandboxBriefCopy } from "./brief/brief_gateway.js";
import { InternalModelCalls, loopbackComplete } from "./brief/internal_model_calls.js";
import { anotherDirection, currentDirections, DirectionsError, directionsPatch, proposeDirections, refineDirection, type DesignDirection } from "./brief/directions.js";

const encoder = new TextEncoder();
const COOKIE_NAME = "seltra_session";
// Photos are saved to the app through this RPC; a 1 MiB cap rejected larger JPEGs (and the stock fallback), leaving tiles blank.
const MAX_RPC_BODY_BYTES = 8 * 1024 * 1024;
const MAX_MODEL_BODY_BYTES = 10 * 1024 * 1024;
const FAILURE_WINDOW_MS = 60_000;

type SessionClaims = {
  sub: string;
  email: string;
  workspaceId: string;
  creditWorkspaceId?: string;
  coreWorkspaceKey?: string;
  storeSlug?: string;
  plan?: string;
  authType?: "local" | "seltra";
};
type PreviewClaims = {
  workspaceId: string;
  sub?: string;
  email?: string;
  creditWorkspaceId?: string;
  coreWorkspaceKey?: string;
  storeSlug?: string;
  plan?: string;
  label: string;
  purpose: "preview" | "preview_session" | "preview_handoff";
  exp: number;
};
type UsageBucket = { requests: number; tokens: number; startedAt: number };
type BudgetState = {
  inFlight: number;
  runs: Map<string, UsageBucket>;
  day: UsageBucket;
  dayKey?: string;
};
type EventSession = {
  userId: string;
  workspaceId: string;
  browser: WebSocket;
  runtime: WebSocket;
  tenantRuntime?: TenantRuntime;
  /** A build turn is running, or the page left mid-turn and the gateway is still watching it finish. */
  isBusy: () => boolean;
  /** Close this page's connection because its workspace slot was released (idle, or the workspace was removed). */
  closeIdle: (reason?: string) => void;
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Safe extra fields for the client (for example `latestVersion` on a plan conflict). */
    readonly details: Record<string, number | string> = {},
  ) {
    super(message);
  }
}

function safeEqual(left: string, right: string): boolean {
  const a = createHash("sha256").update(left).digest();
  const b = createHash("sha256").update(right).digest();
  return timingSafeEqual(a, b);
}

function hasSeltraIdentity(
  claims: SessionClaims,
): claims is SessionClaims & SeltraSessionClaims {
  return (
    claims.authType === "seltra" &&
    typeof claims.coreWorkspaceKey === "string" &&
    typeof claims.storeSlug === "string" &&
    typeof claims.plan === "string"
  );
}

function creditRoleForGateway(
  role: string,
): "reasoning" | "default" | "fast" | "vision" | "image" {
  if (role === "planner" || role === "reasoning") return "reasoning";
  if (role === "fast") return "fast";
  if (role === "vision") return "vision";
  if (role === "image") return "image";
  return "default";
}

function usageReservationId(
  tenantId: string,
  request: IncomingMessage,
): string {
  const key = request.headers["idempotency-key"];
  if (typeof key !== "string" || !key || key.length > 256)
    return randomUUID();
  const digest = createHash("sha256").update(`${tenantId}\0${key}`).digest();
  digest[6] = (digest[6] & 0x0f) | 0x40;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const value = digest.subarray(0, 16).toString("hex");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function cookies(request: IncomingMessage): Map<string, string> {
  return new Map(
    (request.headers.cookie ?? "")
      .split(";")
      .map((pair): [string, string] => {
        const separator = pair.indexOf("=");
        return separator < 0
          ? ["", ""]
          : [
              pair.slice(0, separator).trim(),
              decodeURIComponent(pair.slice(separator + 1).trim()),
            ];
      })
      .filter(([key]) => Boolean(key)),
  );
}

function isHttpsRequest(request: IncomingMessage): boolean {
  return (
    ("encrypted" in request.socket && request.socket.encrypted === true) ||
    request.headers["x-forwarded-proto"] === "https"
  );
}

function setSecurityHeaders(response: ServerResponse): void {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "same-origin");
  response.setHeader("X-Frame-Options", "SAMEORIGIN");
}

/** A page load (the builder's preview frame, or a tab) as opposed to a script's fetch. */
function isPageNavigation(request: IncomingMessage): boolean {
  const dest = request.headers["sec-fetch-dest"];
  return dest === "iframe" || dest === "document" || (!dest && Boolean(request.headers.accept?.includes("text/html")));
}

/**
 * What a preview page load gets while the app is not answering yet: a quiet page that retries on its own. Raw JSON
 * or plain-text errors made the browser show its JSON viewer ("Pretty-print") in the merchant's preview.
 */
function sendPreviewWaitingPage(response: ServerResponse, status: number, frameAncestors: string): void {
  if (response.headersSent) return;
  // Shown inside the builder's preview frame: allow exactly the frame owners the live preview allows.
  response.removeHeader("X-Frame-Options");
  response.setHeader("Content-Security-Policy", `frame-ancestors ${frameAncestors}; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'`);
  response.writeHead(status >= 500 ? 503 : status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "retry-after": "2",
  });
  response.end(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Starting your preview</title><style>html,body{margin:0;height:100%;background:#f7f6f2;color:#555;font:15px/1.5 system-ui,sans-serif}body{display:grid;place-items:center}</style><p>Starting your preview…</p><script>setTimeout(function(){location.reload()},2500)</script>',
  );
}

function sendJson(
  response: ServerResponse,
  status: number,
  value: unknown,
): void {
  if (response.headersSent) return;
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(value));
}

async function readBody(
  request: IncomingMessage,
  limit: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit)
      throw new HttpError(
        413,
        "BODY_TOO_LARGE",
        "Request body exceeds the allowed size.",
      );
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function openAiError(
  response: ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  sendJson(response, status, {
    error: { message, type: "seltra_error", code },
  });
}

function isLoopbackName(value: string): boolean {
  const v = value.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return v === "localhost" || v === "::1" || v === "::ffff:127.0.0.1" || /^127(?:\.\d{1,3}){3}$/.test(v);
}

function primaryHost(request: IncomingMessage, config: GatewayConfig): boolean {
  const requestHost = (request.headers.host ?? "").split(":")[0].toLowerCase();
  if (requestHost === config.GATEWAY_HOST.toLowerCase()) return true;
  // The gateway's own loopback calls (plan design directions call its model route this way). Bound to 0.0.0.0 in
  // production, so the bind address never matches; a loopback Host is trusted only from the loopback socket, which
  // no outside caller can reach.
  if (isLoopbackName(requestHost) && isLoopbackName(request.socket?.remoteAddress ?? "")) return true;
  // Deployed behind a public domain: the bare base domain and any listed hosts
  // are the builder UI; only *.PREVIEW_BASE_DOMAIN hosts are previews.
  if (requestHost === config.PREVIEW_BASE_DOMAIN.toLowerCase()) return true;
  return config.GATEWAY_PUBLIC_HOSTS.split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean)
    .includes(requestHost);
}
//   // if (
//   //   requestHost === "localhost" ||
//   //   requestHost === "127.0.0.1" ||
//   //   requestHost === "::1"
//   // )
//   //   return true;
//   // return requestHost === config.GATEWAY_HOST.toLowerCase();
// }

function mimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return (
    (
      {
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".woff2": "font/woff2",
      } as Record<string, string>
    )[ext] ?? "application/octet-stream"
  );
}

function tokenCount(value: unknown): number {
  try {
    return Math.ceil(JSON.stringify(value).length / 4);
  } catch {
    return 0;
  }
}

/** The configured window, never more than the provider model really accepts. */
function modelContextWindow(model: string, configured: number): number {
  const known = modelInfo(model)?.contextWindow;
  return known ? Math.min(known, configured) : configured;
}

function providerErrorDetails(body: string): {
  code?: string | number;
  message?: string;
} {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return { message: body.slice(0, 300) || undefined };
  }
  if (!payload || typeof payload !== "object") return {};
  const record = payload as Record<string, unknown>;
  const error =
    record.error && typeof record.error === "object"
      ? (record.error as Record<string, unknown>)
      : undefined;
  const firstProviderError = Array.isArray(record.errors)
    ? record.errors.find(
        (item) => item && typeof item === "object",
      ) as Record<string, unknown> | undefined
    : undefined;
  const code = error?.code ?? firstProviderError?.code;
  const message = error?.message ?? firstProviderError?.message;
  return {
    ...(typeof code === "string" || typeof code === "number" ? { code } : {}),
    ...(typeof message === "string"
      ? {
          message: message
            .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
            .replace(/(token|secret|key)=\S+/gi, "$1=[redacted]")
            .slice(0, 300),
        }
      : {}),
  };
}

function statusMessage(status: number, role: string, model: string): string {
  if (status === 401)
    return "Seltra model gateway: the upstream model provider rejected the API key (401). Check MODEL_API_KEY and MODEL_ACCOUNT_ID.";
  if (status === 400)
    return `Seltra model provider rejected the ${role} request (400) for ${model}.`;
  if (status === 404) return `Model not found: ${model}.`;
  if (status === 429) return `Seltra model provider rate limited ${model} (429).`;
  return `Seltra model gateway upstream failure (${status}) for ${model}.`;
}

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

function roleForAlias(
  model: string,
  config: GatewayConfig,
): {
  role: string;
  model: string;
  setting: string;
  contextWindow: number;
  maxOutputTokens: number;
} {
  const roles: Record<
    string,
    {
      role: string;
      model: string | undefined;
      setting: string;
      contextWindow: number;
      maxOutputTokens: number;
    }
  > = {
    "seltra-builder": {
      role: "builder",
      model: config.AI_MODEL_DEFAULT,
      setting: "AI_MODEL_DEFAULT",
      contextWindow: config.SELTRA_BUILDER_CONTEXT_WINDOW,
      maxOutputTokens: config.SELTRA_BUILDER_MAX_OUTPUT_TOKENS,
    },
    "seltra-chat": {
      role: "chat",
      model: config.AI_MODEL_CHAT,
      setting: "AI_MODEL_CHAT",
      contextWindow: config.SELTRA_CHAT_CONTEXT_WINDOW,
      maxOutputTokens: config.SELTRA_CHAT_MAX_OUTPUT_TOKENS,
    },
    "seltra-planner": {
      role: "planner",
      model: config.AI_MODEL_REASONING || config.AI_MODEL_DEFAULT,
      setting: "AI_MODEL_REASONING",
      contextWindow: config.AI_MODEL_REASONING
        ? config.SELTRA_PLANNER_CONTEXT_WINDOW
        : config.SELTRA_BUILDER_CONTEXT_WINDOW,
      maxOutputTokens: config.AI_MODEL_REASONING
        ? config.SELTRA_PLANNER_MAX_OUTPUT_TOKENS
        : config.SELTRA_BUILDER_MAX_OUTPUT_TOKENS,
    },
    "seltra-fast": {
      role: "fast",
      model: config.AI_MODEL_FAST || config.AI_MODEL_DEFAULT,
      setting: "AI_MODEL_FAST",
      contextWindow: config.SELTRA_FAST_CONTEXT_WINDOW,
      maxOutputTokens: config.SELTRA_FAST_MAX_OUTPUT_TOKENS,
    },
    "seltra-vision": {
      role: "vision",
      model: config.AI_MODEL_VISION,
      setting: "AI_MODEL_VISION",
      contextWindow: config.SELTRA_VISION_CONTEXT_WINDOW,
      maxOutputTokens: config.SELTRA_VISION_MAX_OUTPUT_TOKENS,
    },
    "seltra-image": {
      role: "image",
      model: config.AI_MODEL_IMAGE,
      setting: "AI_MODEL_IMAGE",
      contextWindow: config.SELTRA_VISION_CONTEXT_WINDOW,
      maxOutputTokens: config.SELTRA_VISION_MAX_OUTPUT_TOKENS,
    },
  };
  // A session opened before a setting change still asks for the old model by name; if that model is still in a
  // pool or fallback list, serve the request in that list's role instead of failing it.
  const listed = (...lists: Array<string | undefined>) =>
    lists.some((list) => list?.split(",").some((item) => item.split("|")[0].trim() === model));
  const entry =
    roles[model] ??
    Object.values(roles).find((item) => item.model === model) ??
    (listed(config.AI_CHAT_POOL, config.AI_MODEL_CHAT_FALLBACKS)
      ? roles["seltra-chat"]
      : listed(config.AI_BUILDER_POOL)
        ? roles["seltra-builder"]
        : undefined);
  if (!entry)
    throw new HttpError(
      400,
      "UNKNOWN_MODEL",
      "Unknown Seltra model alias: " + model,
    );
  const mapped = entry.model;
  if (!mapped)
    throw new HttpError(
      503,
      "MODEL_NOT_CONFIGURED",
      "Seltra model " + model + " is not configured.",
    );
  return {
    role: entry.role,
    model: mapped,
    setting: entry.setting,
    contextWindow: entry.contextWindow,
    maxOutputTokens: entry.maxOutputTokens,
  };
}

async function main(): Promise<void> {
  const traceStartup = (stage: string) => {
    if (process.env.SELTRA_GATEWAY_TRACE_STARTUP === "1")
      console.log(JSON.stringify({ event: "gateway_startup_stage", stage }));
  };
  traceStartup("begin");
  let config: GatewayConfig;
  try {
    config = loadConfig();
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
    return;
  }

  const controlDirectory = path.resolve(
    config.CONTROL_DIR ?? ".web-dev/control",
  );
  let store: ControlStore = new FileControlStore(controlDirectory);
  traceStartup("config_validated");
  let prismaClient: import("@prisma/client").PrismaClient | undefined;
  if (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL) {
    if (process.env.TEST_DATABASE_URL)
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const [{ PrismaClient }, { PrismaControlStore }] = await Promise.all([
      import("@prisma/client"),
      import("./prisma_control_store.js"),
    ]);
    prismaClient = new PrismaClient();
    store = new PrismaControlStore(prismaClient);
  }
  const workspace = await store.getOrCreateWorkspace(
    "dev-admin",
    config.GATEWAY_WORKSPACE_ID,
    config.GATEWAY_ADMIN_EMAIL,
  );
  traceStartup("workspace_ready");
  const runtimeBase = config.RUNTIME_RPC_URL.replace(/\/+$/, "");
  const jwtSecret = encoder.encode(config.GATEWAY_JWT_SECRET);
  const primaryOrigin = [...config.allowedOrigins][0];
  if (!primaryOrigin) {
    throw new Error(
      "GATEWAY_ALLOWED_ORIGINS must include the primary renderer origin.",
    );
  }
  const modelToken = config.WORKSPACE_MODEL_TOKEN;
  const runtimeRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../..",
  );
  const seltraBackend =
    config.CORE_TOKEN_SECRET &&
    config.CORE_SERVICE_SECRET &&
    config.NEST_INTERNAL_URL
      ? new SeltraBackendClient({
          tokenSecret: config.CORE_TOKEN_SECRET,
          serviceSecret: config.CORE_SERVICE_SECRET,
          internalUrl: config.NEST_INTERNAL_URL,
        })
      : undefined;
  // Credits are held once per run and settled once when the run goes quiet (RUN_BUDGET_ENABLED=0 restores the
  // old reserve/settle around every model call).
  const runBudgets =
    seltraBackend && process.env.RUN_BUDGET_ENABLED?.trim() !== "0"
      ? new RunBudgets({
          backend: {
            reserveRun: (input) => seltraBackend.reserveRunBudget(input),
            settleRun: (input) => seltraBackend.settleRunBudget(input),
          },
          requestedCredits: Math.max(50, Number(process.env.RUN_CREDIT_BUDGET ?? 2500) || 2500),
        })
      : undefined;
  // Step 3A: where tenant runtimes execute. `host` (default) is the original disk/child-process path;
  // `cloudflare` runs each tenant runtime in a Cloudflare Sandbox behind the signed gateway Worker.
  const executionProvider = createExecutionProvider(process.env);
  await executionProvider.assertReady();
  console.info(
    JSON.stringify({
      event: "execution_provider_ready",
      provider: executionProvider.mode,
    }),
  );
  // Build once, keep it durable: save a finished build to a private GitHub repository from inside
  // the sandbox, and restore it into a fresh sandbox, with no model call in either direction.
  // Last-known-good preview (R2 partition `previews/`): after each save, the saved revision is built once into R2 so
  // a returning merchant sees it at once while the sandbox wakes or is recreated. Off with LAST_GOOD_PREVIEW_ENABLED=0.
  const lastGoodBucket = process.env.R2_BUCKET_PREVIEWS?.trim() || process.env.R2_BUCKET_SITES?.trim() || process.env.R2_BUCKET_ROUTES?.trim();
  const lastGoodStore =
    process.env.LAST_GOOD_PREVIEW_ENABLED?.trim() !== "0" && lastGoodBucket && executionProvider instanceof CloudflareSandboxProvider
      ? R2Store.fromEnv({ ...process.env, R2_BUCKET_WORKSPACES: lastGoodBucket, R2_BUCKET_NAME: "" })
      : undefined;
  const lastGood =
    lastGoodStore instanceof R2Store && executionProvider instanceof CloudflareSandboxProvider
      ? new LastGoodPreviews({
          store: lastGoodStore,
          build: async ({ workspaceKey, appDir, artifactKey, sha, env }) => {
            const provider = executionProvider;
            const workspace = {
              run: (argv: string[], cwd: string, timeoutMs?: number) => provider.exec(workspaceKey, argv, { cwd, timeoutMs }),
              writeFiles: (files: Array<{ path: string; base64: string }>) => provider.writeFiles(workspaceKey, files),
              readFiles: (paths: string[]) => provider.readFiles(workspaceKey, paths),
            };
            const artifact = await buildSite({ workspace, store: lastGoodStore, appDir, deploymentId: `lgp-${sha.slice(0, 12)}`, artifactKey, sourceSha: sha, env });
            // The merchant may have started another change while this built: only a build of an unchanged tree counts.
            const [expected, actual] = await Promise.all([
              workspace.run(["git", "rev-parse", "--verify", `${sha}^{tree}`], appDir, 20_000),
              workspace.run(["sh", "-c", SNAPSHOT_SCRIPT], appDir, 60_000),
            ]);
            if (expected.exitCode !== 0 || actual.exitCode !== 0 || actual.stdout.trim().split(/\s+/).pop() !== expected.stdout.trim())
              throw Object.assign(new Error("The app changed while its preview was building."), { code: "SOURCE_CHANGED" });
            return artifact;
          },
        })
      : undefined;
  console.info(JSON.stringify({ event: "last_good_preview_ready", enabled: Boolean(lastGood), bucket: lastGood ? lastGoodBucket : null }));
  const durability = createGatewayDurability({
    env: process.env,
    provider: executionProvider,
    backend: seltraBackend,
    ...(lastGood
      ? {
          onSaved: (runtime: TenantRuntime, saved: Array<{ appId: number; sha: string; appDir: string }>) => {
            void (async () => {
              for (const app of saved) {
                // The same public build variables a publish would use, so the preview talks to the same services.
                let env: Record<string, string> = {};
                try {
                  const services = seltraBackend
                    ? await seltraBackend.publishCall<{ required?: boolean; ready?: boolean; env?: Record<string, string> }>("services-config", { userId: runtime.claims.sub, workspaceKey: runtime.workspaceKey, coreAppId: app.appId })
                    : undefined;
                  env = publicBuildEnv(process.env.PUBLISH_PUBLIC_API_URL?.trim() ?? "", runtime.claims.storeSlug, services?.required && services.ready ? services.env ?? {} : {});
                } catch {
                  env = {};
                }
                await lastGood.capture({ workspaceKey: runtime.workspaceKey, appId: app.appId, appDir: app.appDir, sha: app.sha, env });
              }
            })();
          },
        }
      : {}),
  });
  // Step 3E: publish from the sha-verified GitHub save. Off unless PUBLISH_ENABLED=true and the Backend client and
  // durability are present. PUBLISH_PROVIDER=cloudflare builds in the workspace sandbox and serves from R2 through the
  // subdomain router; otherwise (legacy) Vercel builds from GitHub. VERCEL_TOKEN stays useful during the migration
  // window: it lets a merchant roll back to a Vercel-era deployment and closes Vercel projects on unpublish.
  const publishRoutesStore =
    process.env.PUBLISH_DIRECT_URL?.trim() !== "true" && process.env.R2_BUCKET_ROUTES?.trim()
      ? R2Store.fromEnv({ ...process.env, R2_BUCKET_WORKSPACES: process.env.R2_BUCKET_ROUTES, R2_BUCKET_NAME: "" })
      : undefined;
  const publishRoutes =
    publishRoutesStore instanceof R2Store
      ? { store: publishRoutesStore, rootDomain: process.env.PUBLISH_ROOT_DOMAIN?.trim() || "seltra.co" }
      : undefined;
  if (publishRoutesStore && !(publishRoutesStore instanceof R2Store))
    console.warn(JSON.stringify({ event: "publish_routes_disabled", reason: "r2_not_configured", missing: publishRoutesStore.missing }));
  const publishProvider = process.env.PUBLISH_PROVIDER?.trim().toLowerCase() === "cloudflare" ? "cloudflare" : "vercel";
  const cloudflareHosting = publishProvider === "cloudflare" && publishRoutes ? createCloudflareHosting(process.env, executionProvider) : undefined;
  if (publishProvider === "cloudflare" && !cloudflareHosting)
    console.error(JSON.stringify({ event: "publish_provider_unavailable", provider: "cloudflare", reason: publishRoutes ? "hosting_not_configured" : "routes_bucket_missing" }));
  const vercelPublisher = process.env.VERCEL_TOKEN?.trim()
    ? new VercelPublisher({ vercelToken: process.env.VERCEL_TOKEN.trim(), vercelTeamId: process.env.VERCEL_TEAM_ID?.trim() })
    : undefined;
  const publishOrchestrator =
    process.env.PUBLISH_ENABLED?.trim() === "true" &&
    (publishProvider === "cloudflare" ? Boolean(cloudflareHosting) : Boolean(vercelPublisher)) &&
    seltraBackend &&
    durability
      ? new PublishOrchestrator({
          ...(vercelPublisher ? { vercel: vercelPublisher } : {}),
          ...(cloudflareHosting ? { cloudflare: cloudflareHosting.hosting } : {}),
          backend: { call: (route, payload) => seltraBackend.publishCall(route, payload) },
          publicApiUrl: process.env.PUBLISH_PUBLIC_API_URL?.trim() ?? "",
          // Real hostnames (`<slug>.seltra.co`) need a routes bucket the subdomain router Worker reads. Without
          // R2_BUCKET_ROUTES, or while PUBLISH_DIRECT_URL=true, publishing stays in dev mode (Vercel URL only).
          ...(publishRoutes ? { routes: publishRoutes } : {}),
        })
      : undefined;
  console.info(JSON.stringify({ event: "publish_ready", enabled: Boolean(publishOrchestrator), provider: publishOrchestrator?.provider ?? null, mode: publishRoutes ? "hostname" : "direct" }));
  const tenantRuntimes = seltraBackend
    ? new TenantRuntimeSupervisor({
        root: runtimeRoot,
        dataRoot: path.resolve(config.WORKSPACE_ROOT),
        gatewayPort: config.GATEWAY_PORT,
        maxActive: config.MAX_ACTIVE_WORKSPACES,
        idleMs: config.WORKSPACE_IDLE_TTL_SECONDS * 1000,
        connectedIdleMs: config.WORKSPACE_CONNECTED_IDLE_TTL_SECONDS * 1000,
        // eventSessions is declared below; these run only after startup, once requests arrive.
        isBusy: (runtime) => [...eventSessions].some((pair) => pair.tenantRuntime === runtime && pair.isBusy()),
        onRelease: (runtime, reason) => {
          for (const pair of [...eventSessions]) if (pair.tenantRuntime === runtime) pair.closeIdle(reason);
        },
        env: process.env,
        executionProvider,
        ...(durability
          ? { onRemoteReady: (runtime) => durability.restore(runtime) }
          : {}),
      })
    : undefined;
  // Model calls the gateway makes for a merchant without a sandbox (Plan design directions).
  const internalModelCalls = new InternalModelCalls<SeltraSessionClaims>();
  const localClaims: SessionClaims = {
    sub: "dev-admin",
    email: config.GATEWAY_ADMIN_EMAIL,
    workspaceId: workspace.workspaceId,
    authType: "local",
  };
  const runtimeFor = async (
    claims: SessionClaims,
    intent: ExecutionIntent = "user_send",
  ): Promise<{
    baseUrl: string;
    rpcSecret: string;
    modelToken: string;
    tenantRuntime?: TenantRuntime;
  }> => {
    if (claims.authType !== "seltra") {
      return {
        baseUrl: runtimeBase,
        rpcSecret: config.RUNTIME_RPC_SECRET,
        modelToken,
      };
    }
    if (!seltraBackend || !tenantRuntimes || !hasSeltraIdentity(claims)) {
      throw new HttpError(
        503,
        "SELTRA_INTEGRATION_UNAVAILABLE",
        "Seltra Core integration is not configured.",
      );
    }
    await seltraBackend.assertEntitlement(claims);
    try {
      const tenantRuntime = await tenantRuntimes.get(claims, intent);
      return { ...tenantRuntime, tenantRuntime };
    } catch (error) {
      if (error instanceof TenantRuntimeError)
        throw new HttpError(error.status, error.code, error.message);
      throw error;
    }
  };
  /** Signed-gateway headers for a call to a remote (sandbox) runtime; empty for local runtimes. */
  const sandboxHeaders = (
    runtime: { tenantRuntime?: TenantRuntime },
    method: string,
    url: string,
  ): Record<string, string> =>
    runtime.tenantRuntime?.remote?.signUrl(method, url) ?? {};
  const failedLogins = new Map<string, number[]>();
  const sessionOwners = new Map<
    string,
    { userId: string; workspaceId: string }
  >();
  const eventSessions = new Set<EventSession>();
  // A sandbox runtime keeps a session (and its running chat) alive for a while after its events
  // socket drops. Remember it per user and workspace so the browser's next socket resumes that
  // session, and replays what it missed, instead of starting a new one. In memory only: no polling,
  // no keepalive and no database traffic.
  const RESUME_WINDOW_MS = 10 * 60_000;
  const resumableSessions = new Map<
    string,
    {
      runtimeSessionId: string;
      lastSeq: number;
      expiresAt: number;
      timer: NodeJS.Timeout;
    }
  >();
  const budgetStates = new Map<string, BudgetState>();
  // The run a workspace is currently driving, learned from the browser's own RPC header (never trusted for
  // authorization; it only names which run to annotate once the agent finishes a turn).
  const latestRunIds = new Map<string, string>();
  const breakerRegistry = createBreakerRegistry({
    failureThreshold: 3,
    windowMs: 30_000,
    cooldownMs: 15_000,
    halfOpenMaxProbes: 1,
  });
  // Workers AI and Groq are separate billing boundaries with their own hard monthly ceilings.
  const spendGuard = new ProviderSpendGuard({
    budgets: {
      cloudflare: config.WORKERS_AI_MONTHLY_BUDGET_USD,
      groq: config.GROQ_MONTHLY_BUDGET_USD,
    },
    alertRatios: config.PROVIDER_BUDGET_ALERT_RATIOS.split(",")
      .map((value) => Number(value.trim()))
      .filter((value) => value > 0 && value < 1),
    loadMonthToDate: store.usageCostSince
      ? async (since) => {
          const rows = await store.usageCostSince!(since);
          return rows.map((row) => ({
            provider: parseModelRef(row.model).provider,
            usd: callCostUsd(row.model, row.inputTokens, row.cachedInputTokens, row.outputTokens),
          }));
        }
      : undefined,
    alert: (record) => {
      console.warn(JSON.stringify(record));
      if (config.SPEND_ALERT_WEBHOOK_URL)
        void fetch(config.SPEND_ALERT_WEBHOOK_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: `Seltra ${record.event}: ${record.provider} ${record.spentUsd} / ${record.budgetUsd} USD (${record.month})`, ...record }),
          signal: AbortSignal.timeout(5_000),
        }).catch(() => undefined);
    },
  });
  await spendGuard.refresh().catch((error) =>
    console.warn(JSON.stringify({ event: "provider_spend_refresh_failed", message: String((error as Error)?.message ?? error).slice(0, 160) })),
  );
  setInterval(() => void spendGuard.refresh().catch(() => undefined), 5 * 60_000).unref();
  const chatLimiter = new ChatRateLimiter({
    perMinute: config.CHAT_MAX_REQUESTS_PER_MINUTE,
    perDay: config.CHAT_MAX_REQUESTS_PER_DAY,
  });
  if (store.chatCallsSince) {
    const dayStart = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
    await store.chatCallsSince(dayStart).then((rows) => chatLimiter.seed(rows)).catch((error) =>
      console.warn(JSON.stringify({ event: "chat_limit_restore_failed", message: String((error as Error)?.message ?? error).slice(0, 160) })),
    );
  }
  const providerEndpoint = (provider: ProviderId): { base: string; key: string | undefined; label: string } =>
    provider === "groq"
      ? { base: config.GROQ_BASE_URL, key: config.GROQ_API_KEY, label: "Groq" }
      : provider === "gemini"
        ? { base: config.GEMINI_BASE_URL, key: config.GEMINI_API_KEY, label: "Gemini" }
        : provider === "openrouter"
          ? { base: config.OPENROUTER_BASE_URL, key: config.OPENROUTER_API_KEY, label: "OpenRouter" }
          : { base: config.modelBaseUrl, key: config.MODEL_API_KEY, label: "Cloudflare" };
  const providerConfigured = (provider: ProviderId) => {
    const endpoint = providerEndpoint(provider);
    return Boolean(endpoint.key && endpoint.base);
  };
  // Spreads builds and Chat over several models so one model's rate limit does not cap concurrency.
  const uploadQuota = new UploadQuota({
    files: config.UPLOAD_MAX_FILES_PER_DAY,
    bytes: config.UPLOAD_MAX_MB_PER_DAY * 1_048_576,
  });
  const balancer = new ModelBalancer();
  const modelQueue = new ModelQueue({
    maxActive: config.MODEL_GLOBAL_MAX_CONCURRENT,
    maxPerKey: config.MODEL_MAX_CONCURRENT_REQUESTS,
  });
  const builderPool = parsePool(config.AI_BUILDER_POOL);
  const chatPool = parsePool(config.AI_CHAT_POOL);
  console.log(JSON.stringify({ event: "model_pools", builder: builderPool.map((m) => m.ref), chat: chatPool.map((m) => m.ref) }));
  for (const [setting, ref] of Object.entries({
    AI_MODEL_DEFAULT: config.AI_MODEL_DEFAULT,
    AI_MODEL_REASONING: config.AI_MODEL_REASONING,
    AI_MODEL_FAST: config.AI_MODEL_FAST,
    AI_MODEL_VISION: config.AI_MODEL_VISION,
    AI_MODEL_IMAGE: config.AI_MODEL_IMAGE,
    AI_MODEL_CHAT: config.AI_MODEL_CHAT,
  })) {
    const retiredOn = ref ? modelInfo(ref)?.retiredOn : undefined;
    if (retiredOn) console.error(JSON.stringify({ event: "model_retired_configured", setting, model: ref, retiredOn }));
  }
  const previewProxy = httpProxy.createProxyServer({
    ws: true,
    // Preserve the public per-app hostname for the runtime's local proxy,
    // which uses it to select the corresponding dev server.
    changeOrigin: false,
    xfwd: false,
    timeout: 120_000,
  });
  const previewCookieRefreshes = new WeakMap<IncomingMessage, string>();
  const distRoot = path.resolve(
    config.WEB_DIST_DIR ??
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../dist-web",
      ),
  );
  const nest = await NestFactory.create(GatewayModule, { logger: false });
  traceStartup("nest_created");
  nest.use((request: IncomingMessage, response: ServerResponse) => {
    observeRequest(request, response);
    setSecurityHeaders(response);
    void route(request, response).catch((error: unknown) => {
      const err =
        error instanceof HttpError
          ? error
          : new HttpError(
              500,
              "INTERNAL_ERROR",
              "The gateway could not complete the request.",
            );
      if (err.status === 404)
        console.warn(
          JSON.stringify({
            event: "gateway_404",
            method: request.method,
            host: request.headers.host,
            url: request.url,
            code: err.code,
          }),
        );
      if (!response.headersSent) {
        if (err.code === "PREVIEW_TOKEN_REQUIRED") {
          response.removeHeader("X-Frame-Options");
          response.setHeader(
            "Content-Security-Policy",
            `frame-ancestors 'self' ${[...config.allowedOrigins].join(" ")}; default-src 'none'; script-src 'unsafe-inline'`,
          );
          response.setHeader("Cache-Control", "no-store");
          const host = (request.headers.host ?? "").split(":")[0].toLowerCase();
          const suffix = "." + config.PREVIEW_BASE_DOMAIN.toLowerCase();
          const label = host.endsWith(suffix)
            ? host.slice(0, -suffix.length)
            : "";
          const isNavigation =
            request.headers.accept?.includes("text/html") ||
            request.headers["sec-fetch-dest"] === "iframe" ||
            request.headers["sec-fetch-dest"] === "document";
          if (
            isNavigation &&
            /^(?:app-[1-9]\d{0,14}|ws-[a-f0-9]{12}-app-[1-9]\d{0,14})$/.test(
              label,
            )
          ) {
            const message = JSON.stringify({
              type: "seltra:preview-auth-expired",
              label,
            }).replaceAll("<", "\\u003c");
            const targetOrigin = JSON.stringify(primaryOrigin).replaceAll(
              "<",
              "\\u003c",
            );
            response.writeHead(401, {
              "content-type": "text/html; charset=utf-8",
            });
            response.end(
              `<!doctype html><meta charset="utf-8"><title>Preview access expired</title><p>Refreshing preview...</p><script>parent.postMessage(${message},${targetOrigin});</script>`,
            );
            return;
          }
          sendJson(response, 401, {
            ok: false,
            error: { code: err.code, message: err.message },
          });
        } else if (
          err.status >= 404 &&
          isPageNavigation(request) &&
          (request.headers.host ?? "").split(":")[0].toLowerCase().endsWith("." + config.PREVIEW_BASE_DOMAIN.toLowerCase())
        ) {
          sendPreviewWaitingPage(response, err.status, `'self' ${[...config.allowedOrigins].join(" ")}`);
        } else {
          sendJson(response, err.status, {
            ok: false,
            error: { code: err.code, message: err.message, ...err.details },
          });
        }
      } else response.destroy();
    });
  });
  await nest.listen(config.GATEWAY_PORT, config.GATEWAY_HOST);
  traceStartup("http_listening");
  const server = nest.getHttpServer() as Server;
  startGatewayObservability(server, () => ({ modelQueue: modelQueue.snapshot() }));
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_RPC_BODY_BYTES,
  });

  previewProxy.on("proxyReq", (proxyRequest) => {
    proxyRequest.removeHeader("cookie");
    proxyRequest.removeHeader("authorization");
    proxyRequest.removeHeader("x-runtime-session");
  });
  previewProxy.on("proxyRes", (proxyResponse, request, response) => {
    proxyResponse.headers["x-content-type-options"] = "nosniff";
    proxyResponse.headers["referrer-policy"] = "same-origin";
    const refreshedCookie = previewCookieRefreshes.get(request);
    if (refreshedCookie) {
      const existingCookies = proxyResponse.headers["set-cookie"];
      proxyResponse.headers["set-cookie"] = [
        ...(Array.isArray(existingCookies)
          ? existingCookies
          : existingCookies
            ? [existingCookies]
            : []),
        refreshedCookie,
      ];
    }
    // Previews are intentionally cross-origin subdomains of the renderer.
    // SAMEORIGIN would prevent their iframe from rendering.
    delete proxyResponse.headers["x-frame-options"];
    response.removeHeader("X-Frame-Options");
  });
  previewProxy.on("error", (_error, request, response) => {
    if (response && "writeHead" in response && !response.headersSent && isPageNavigation(request)) {
      sendPreviewWaitingPage(response as ServerResponse, 502, `'self' ${[...config.allowedOrigins].join(" ")}`);
      return;
    }
    if (response && "writeHead" in response && !response.headersSent) {
      (response as ServerResponse).writeHead(502, {
        "content-type": "text/plain",
      });
      (response as ServerResponse).end("Preview is unavailable.");
    }
  });

  async function authenticate(
    request: IncomingMessage,
  ): Promise<SessionClaims | null> {
    const authorization = request.headers.authorization;
    const bearer =
      typeof authorization === "string"
        ? authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
        : undefined;
    if (bearer) {
      if (!seltraBackend)
        throw new HttpError(
          503,
          "SELTRA_INTEGRATION_UNAVAILABLE",
          "Seltra Core integration is not configured.",
        );
      try {
        return {
          ...(await seltraBackend.authenticate(bearer)),
          authType: "seltra",
        };
      } catch (error) {
        if (error instanceof SeltraBackendError)
          throw new HttpError(error.status, error.code, error.message);
        throw error;
      }
    }
    const token = cookies(request).get(COOKIE_NAME);
    if (!token) return null;
    try {
      const verified = await jwtVerify(token, jwtSecret, {
        algorithms: ["HS256"],
      });
      if (
        typeof verified.payload.sub !== "string" ||
        typeof verified.payload.email !== "string" ||
        typeof verified.payload.workspaceId !== "string"
      )
        return null;
      return { ...(verified.payload as SessionClaims), authType: "local" };
    } catch {
      return null;
    }
  }

  function checkOrigin(request: IncomingMessage): void {
    const origin = request.headers.origin;
    if (!origin || !config.allowedOrigins.has(origin))
      throw new HttpError(
        403,
        "ORIGIN_FORBIDDEN",
        "Request origin is not allowed.",
      );
  }

  async function sessionCookie(
    token: string,
    request: IncomingMessage,
  ): Promise<string> {
    const secure = isHttpsRequest(request);
    return (
      COOKIE_NAME +
      "=" +
      encodeURIComponent(token) +
      "; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200" +
      (secure ? "; Secure" : "")
    );
  }

  function previewIdentityClaims(claims: SessionClaims) {
    return {
      workspaceId: claims.workspaceId,
      sub: claims.sub,
      email: claims.email,
      ...(claims.creditWorkspaceId
        ? { creditWorkspaceId: claims.creditWorkspaceId }
        : {}),
      ...(claims.coreWorkspaceKey
        ? { coreWorkspaceKey: claims.coreWorkspaceKey }
        : {}),
      ...(claims.storeSlug ? { storeSlug: claims.storeSlug } : {}),
      ...(claims.plan ? { plan: claims.plan } : {}),
    };
  }

  async function issuePreviewToken(
    label: string,
    claims: SessionClaims = localClaims,
  ): Promise<string> {
    return new SignJWT({
      ...previewIdentityClaims(claims),
      label,
      purpose: "preview",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(config.PREVIEW_TOKEN_TTL)
      .sign(jwtSecret);
  }

  async function issuePreviewSessionToken(
    label: string,
    claims: SessionClaims = localClaims,
  ): Promise<string> {
    return new SignJWT({
      ...previewIdentityClaims(claims),
      label,
      purpose: "preview_session",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(`${config.PREVIEW_SESSION_TTL_SECONDS}s`)
      .sign(jwtSecret);
  }

  /**
   * "Open preview in a new tab": a link a merchant can see, hover, copy or share must not carry a reusable credential.
   * The dashboard mints one of these per click; it is valid for 60 seconds and accepted exactly once (exchanged for the
   * HttpOnly preview cookie and a redirect to the clean URL), so a copied link is dead after it has been opened.
   */
  const consumedHandoffs = new Map<string, number>();
  async function issuePreviewHandoffToken(label: string, claims: SessionClaims): Promise<string> {
    return new SignJWT({ ...previewIdentityClaims(claims), label, purpose: "preview_handoff" })
      .setProtectedHeader({ alg: "HS256" })
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime("60s")
      .sign(jwtSecret);
  }
  /** True the first time a handoff token is used; false on every replay. */
  function consumeHandoff(claims: PreviewClaims): boolean {
    const jti = (claims as unknown as { jti?: unknown }).jti;
    if (typeof jti !== "string" || !jti) return false;
    const now = Math.floor(Date.now() / 1000);
    for (const [key, exp] of consumedHandoffs) if (exp < now) consumedHandoffs.delete(key);
    if (consumedHandoffs.has(jti)) return false;
    consumedHandoffs.set(jti, claims.exp);
    return true;
  }

  function previewCookie(token: string): string {
    return (
      "seltra_preview=" +
      encodeURIComponent(token) +
      // The preview is embedded in the builder (a different site), so the session cookie must
      // be allowed in a cross-site frame: SameSite=None (which requires Secure; browsers accept
      // Secure cookies on localhost over http).
      "; Path=/; HttpOnly; SameSite=None; Secure; Max-Age=" +
      config.PREVIEW_SESSION_TTL_SECONDS
    );
  }

  async function rewriteWithPreviewTokens<T>(
    payload: T,
    claims: SessionClaims = localClaims,
  ): Promise<T> {
    const tenantScoped = claims.authType === "seltra";
    const rewritten = rewritePreviewUrls(
      payload,
      tenantScoped ? claims.coreWorkspaceKey : claims.workspaceId,
      config.PREVIEW_BASE_DOMAIN,
      config.previewScheme,
      config.previewPort === undefined ? undefined : String(config.previewPort),
      tenantScoped,
    );
    const visit = async (value: unknown, key?: string): Promise<unknown> => {
      if (
        typeof value === "string" &&
        (key === "proxyUrl" ||
          key === "previewUrl" ||
          key === "url" ||
          key === "appUrl" ||
          key === "originalUrl")
      ) {
        try {
          const url = new URL(value);
          if (url.hostname.endsWith("." + config.PREVIEW_BASE_DOMAIN)) {
            const label = url.hostname.slice(
              0,
              -("." + config.PREVIEW_BASE_DOMAIN).length,
            );
            if (
              /^(?:app-[1-9]\d{0,14}|ws-[a-f0-9]{12}-app-[1-9]\d{0,14})$/.test(
                label,
              )
            )
              url.searchParams.set(
                "preview_token",
                await issuePreviewToken(label, claims),
              );
            return url.toString();
          }
        } catch {
          /* keep the engine payload unchanged */
        }
        return value;
      }
      if (Array.isArray(value))
        return Promise.all(value.map((item) => visit(item)));
      if (value && typeof value === "object")
        return Object.fromEntries(
          await Promise.all(
            Object.entries(value).map(async ([childKey, child]) => [
              childKey,
              await visit(child, childKey),
            ]),
          ),
        );
      return value;
    };
    return (await visit(rewritten)) as T;
  }

  type PreviewUpstream =
    | { kind: "local"; port: number; host: string }
    | {
        kind: "remote";
        origin: string;
        pathPrefix: string;
        sign: (method: string, url: string) => Record<string, string>;
      };

  async function resolvePreviewPort(
    label: string,
    claims: SessionClaims,
  ): Promise<PreviewUpstream> {
    const tenantMatch = label.match(
      /^ws-([a-f0-9]{12})-app-([1-9]\d{0,14})$/,
    );
    const localMatch = label.match(/^app-([1-9]\d{0,14})$/);
    if (
      (claims.authType === "seltra" &&
        (!tenantMatch || tenantMatch[1] !== claims.coreWorkspaceKey)) ||
      (claims.authType !== "seltra" && !localMatch)
    )
      throw new HttpError(404, "PREVIEW_NOT_FOUND", "Preview not found.");
    const appId = Number(tenantMatch?.[2] ?? localMatch?.[1]);
    const runtime = await runtimeFor(claims, "preview_open");
    const remote = runtime.tenantRuntime?.remote;
    if (remote) {
      // The sandbox Worker resolves and validates the app's dev-server port itself
      // (`/preview/<appId>` -> runtime `internal/preview-target`), so the gateway forwards the
      // request to the signed preview route instead of a local port.
      const target = new URL(remote.previewBaseUrl(appId));
      return {
        kind: "remote",
        origin: target.origin,
        pathPrefix: target.pathname,
        sign: remote.signUrl,
      };
    }
    const response = await fetch(
      runtime.baseUrl + "/internal/preview-target/" + appId,
      {
        headers: { authorization: "Bearer " + runtime.rpcSecret },
        signal: AbortSignal.timeout(3_000),
      },
    );
    if (!response.ok)
      throw new HttpError(404, "PREVIEW_NOT_FOUND", "Preview is not running.");
    const target = (await response.json()) as {
      appId?: unknown;
      port?: unknown;
      host?: unknown;
      hostname?: unknown;
    };
    if (
      target.appId !== appId ||
      target.host !== "127.0.0.1" ||
      typeof target.port !== "number" ||
      !Number.isInteger(target.port) ||
      target.port < 1024 ||
      target.port > 65535 ||
      target.port === config.GATEWAY_PORT
    ) {
      throw new HttpError(
        403,
        "PREVIEW_TARGET_FORBIDDEN",
        "Preview target failed gateway validation.",
      );
    }
    // The app proxy answers 421 unless the Host header equals its own preview origin
    // (`app-<id>.localhost:<port>`). Tenant labels (`ws-<key>-app-<id>`) are not that
    // origin, so forward the hostname the runtime reports for the proxy.
    const hostname =
      typeof target.hostname === "string" &&
      /^(?:app-[1-9]\d{0,14}\.localhost|localhost|127\.0\.0\.1)$/.test(target.hostname)
        ? target.hostname
        : `${label}.localhost`;
    return { kind: "local", port: target.port, host: `${hostname}:${target.port}` };
  }

  async function validPreviewToken(
    token: string | undefined,
    label: string,
    purposes: readonly PreviewClaims["purpose"][],
  ): Promise<PreviewClaims | null> {
    if (!token) return null;
    try {
      const verified = await jwtVerify(token, jwtSecret, {
        algorithms: ["HS256"],
      });
      const claims = verified.payload as unknown as PreviewClaims;
      const tenantLabelMatches =
        typeof claims.coreWorkspaceKey === "string" &&
        label.startsWith(`ws-${claims.coreWorkspaceKey}-app-`);
      if (
        !purposes.includes(claims.purpose) ||
        (claims.coreWorkspaceKey
          ? !tenantLabelMatches
          : claims.workspaceId !== workspace.workspaceId) ||
        claims.label !== label ||
        typeof claims.exp !== "number"
      )
        return null;
      return claims;
    } catch {
      return null;
    }
  }

  async function previewIdentity(
    claims: PreviewClaims,
  ): Promise<SessionClaims | null> {
    if (claims.coreWorkspaceKey) {
      if (
        typeof claims.sub !== "string" ||
        typeof claims.email !== "string" ||
        typeof claims.coreWorkspaceKey !== "string" ||
        typeof claims.storeSlug !== "string" ||
        typeof claims.plan !== "string" ||
        !seltraBackend
      )
        return null;
      const identity: SeltraSessionClaims & { authType: "seltra" } = {
        sub: claims.sub,
        email: claims.email,
        workspaceId: claims.workspaceId,
        creditWorkspaceId: claims.creditWorkspaceId,
        coreWorkspaceKey: claims.coreWorkspaceKey,
        storeSlug: claims.storeSlug,
        plan: claims.plan,
        authType: "seltra" as const,
      };
      try {
        await seltraBackend.assertEntitlement(identity);
      } catch (error) {
        if (error instanceof SeltraBackendError)
          throw new HttpError(error.status, error.code, error.message);
        throw error;
      }
      return identity;
    }
    return claims.workspaceId === workspace.workspaceId ? localClaims : null;
  }

  async function validatePreviewAccess(
    request: IncomingMessage,
    response: ServerResponse,
    label: string,
  ): Promise<SessionClaims | null> {
    // Local-dev shortcut for single-workspace previews (`app-<id>`). Tenant previews
    // (`ws-<key>-app-<id>`) need their signed token so the request carries tenant claims;
    // returning local claims for them made the gateway answer PREVIEW_NOT_FOUND.
    if (
      config.NODE_ENV !== "production" &&
      (config.GATEWAY_HOST === "127.0.0.1" ||
        config.GATEWAY_HOST === "localhost") &&
      /^app-[1-9]\d{0,14}$/.test(label)
    )
      return localClaims;
    const url = new URL(request.url ?? "/", "http://gateway.invalid");
    const queryToken = url.searchParams.get("preview_token") ?? undefined;
    const queryCandidate = await validPreviewToken(queryToken, label, ["preview", "preview_handoff"]);
    // A handoff token works once; a replayed one is treated as no token at all.
    const queryClaims = queryCandidate && (queryCandidate.purpose !== "preview_handoff" || consumeHandoff(queryCandidate)) ? queryCandidate : null;
    if (queryClaims) {
      const identity = await previewIdentity(queryClaims);
      if (!identity) return null;
      const sessionToken = await issuePreviewSessionToken(label, identity);
      url.searchParams.delete("preview_token");
      response.setHeader("Set-Cookie", previewCookie(sessionToken));
      response.removeHeader("X-Frame-Options");
      response.writeHead(302, { location: url.pathname + url.search });
      response.end();
      return null;
    }

    const cookieToken = cookies(request).get("seltra_preview");
    const cookieClaims = await validPreviewToken(cookieToken, label, [
      "preview",
      "preview_session",
    ]);
    if (!cookieClaims) return null;
    const identity = await previewIdentity(cookieClaims);
    if (!identity) return null;

    if (url.searchParams.has("preview_token")) {
      url.searchParams.delete("preview_token");
      request.url = url.pathname + url.search;
    }
    const remainingSeconds = cookieClaims.exp - Math.floor(Date.now() / 1000);
    if (
      cookieClaims.purpose === "preview" ||
      remainingSeconds < config.PREVIEW_SESSION_TTL_SECONDS / 2
    ) {
      previewCookieRefreshes.set(
        request,
        previewCookie(await issuePreviewSessionToken(label, identity)),
      );
    }
    return identity;
  }

  function budgetState(workspaceId: string): BudgetState {
    let state = budgetStates.get(workspaceId);
    if (!state) {
      state = {
        inFlight: 0,
        runs: new Map(),
        day: { requests: 0, tokens: 0, startedAt: Date.now() },
      };
      budgetStates.set(workspaceId, state);
    }
    rollBudgetDay(state);
    return state;
  }

  function budgetBucket(state: BudgetState, runId: string): UsageBucket {
    if (runId.endsWith(utcDay())) return state.day;
    let bucket = state.runs.get(runId);
    if (!bucket) {
      bucket = { requests: 0, tokens: 0, startedAt: Date.now() };
      state.runs.set(runId, bucket);
    }
    return bucket;
  }

  async function usageSummary(claims: SessionClaims): Promise<unknown> {
    const rows = await store.listUsage(claims.workspaceId);
    const byRole: Record<
      string,
      { inputTokens: number; outputTokens: number; requests: number }
    > = {};
    const byRun: Record<
      string,
      {
        inputTokens: number;
        outputTokens: number;
        tokens: number;
        requests: number;
      }
    > = {};
    for (const row of rows) {
      const role = (byRole[row.role] ??= {
        inputTokens: 0,
        outputTokens: 0,
        requests: 0,
      });
      role.inputTokens += row.inputTokens;
      role.outputTokens += row.outputTokens;
      role.requests++;
      const run = (byRun[row.runId] ??= {
        inputTokens: 0,
        outputTokens: 0,
        tokens: 0,
        requests: 0,
      });
      run.inputTokens += row.inputTokens;
      run.outputTokens += row.outputTokens;
      run.tokens += row.inputTokens + row.outputTokens;
      run.requests++;
    }
    return {
      byRole,
      byRun,
      tokensPerRun: Object.fromEntries(
        Object.entries(byRun).map(([runId, value]) => [runId, value.tokens]),
      ),
    };
  }

  // OpenAI-compatible image generation for the sandbox's generate_image tool. Without this route the agent's
  // image calls 404 and builds fall back to unrelated stock photos. Uses the Workers AI image model on the same
  // account/key as the chat models.
  // Parallel image calls to the provider; the rest wait their turn instead of all timing out together.
  const IMAGE_MAX_PARALLEL = Number(process.env.SELTRA_IMAGE_MAX_PARALLEL ?? 6);
  // A model request that never answers used to hold the agent on "Thinking…" forever (the only abort was the browser
  // disconnecting). Give the first byte a deadline and retry, and give a stream an idle deadline.
  const MODEL_FIRST_BYTE_TIMEOUT_MS = Number(process.env.SELTRA_MODEL_FIRST_BYTE_TIMEOUT_MS ?? 90_000);
  const MODEL_STREAM_IDLE_TIMEOUT_MS = Number(process.env.SELTRA_MODEL_STREAM_IDLE_TIMEOUT_MS ?? 120_000);
  const MODEL_JSON_TIMEOUT_MS = Number(process.env.SELTRA_MODEL_JSON_TIMEOUT_MS ?? 180_000);
  const IMAGE_UPSTREAM_ATTEMPTS = 3;
  const IMAGE_UPSTREAM_TIMEOUT_MS = 30_000;
  let imageSlotsInUse = 0;
  const imageSlotWaiters: Array<() => void> = [];
  async function withImageSlot<T>(task: () => Promise<T>): Promise<T> {
    if (imageSlotsInUse >= IMAGE_MAX_PARALLEL) await new Promise<void>((resolve) => imageSlotWaiters.push(resolve));
    imageSlotsInUse++;
    try {
      return await task();
    } finally {
      imageSlotsInUse--;
      imageSlotWaiters.shift()?.();
    }
  }

  async function handleImageRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(
        (await readBody(request, MAX_MODEL_BODY_BYTES)).toString("utf8"),
      ) as Record<string, unknown>;
    } catch {
      throw new HttpError(400, "INVALID_REQUEST", "Request body must be valid JSON.");
    }
    const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 2000) : "";
    if (!prompt) throw new HttpError(400, "INVALID_REQUEST", "A prompt is required.");
    const runBase = config.modelBaseUrl.replace(/\/ai\/v1\/?$/, "/ai/run");
    if (!config.MODEL_API_KEY || !config.modelBaseUrl || runBase === config.modelBaseUrl) {
      openAiError(response, 503, "IMAGE_PROVIDER_NOT_CONFIGURED", "Image generation needs MODEL_API_KEY and MODEL_ACCOUNT_ID.");
      return;
    }
    const imageModel = process.env.AI_MODEL_IMAGE_GEN?.trim() || "@cf/black-forest-labs/flux-1-schnell";
    // A store needs ten or more photos at once. One hung or rate-limited request used to hold a photo for the whole
    // 90s budget and then fail silently, so: cap how many run against the provider together, give each attempt a short
    // deadline, retry rate limits and server errors with jitter, and log what happened.
    const upstream = await withImageSlot(async () => {
      let last: Response | undefined;
      for (let attempt = 1; attempt <= IMAGE_UPSTREAM_ATTEMPTS; attempt++) {
        const startedAt = Date.now();
        last = await fetch(`${runBase}/${imageModel}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${config.MODEL_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ prompt, steps: 4 }),
          signal: AbortSignal.timeout(IMAGE_UPSTREAM_TIMEOUT_MS),
        }).catch(() => undefined);
        const elapsedMs = Date.now() - startedAt;
        if (last?.ok) {
          console.info(JSON.stringify({ event: "image_upstream_ok", attempt, elapsedMs }));
          return last;
        }
        console.warn(JSON.stringify({ event: "image_upstream_failed", status: last?.status ?? 0, attempt, elapsedMs }));
        const retryable = !last || last.status === 429 || last.status >= 500;
        if (!retryable || attempt === IMAGE_UPSTREAM_ATTEMPTS) return undefined;
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt + Math.random() * 400));
      }
      return undefined;
    });
    if (!upstream?.ok) {
      openAiError(response, 502, "IMAGE_PROVIDER_FAILED", "The image provider did not return an image.");
      return;
    }
    const payload = (await upstream.json().catch(() => ({}))) as { result?: { image?: string } };
    const image = payload.result?.image;
    if (!image) {
      openAiError(response, 502, "IMAGE_PROVIDER_EMPTY", "The image provider returned no image.");
      return;
    }
    sendJson(response, 200, { created: Math.floor(Date.now() / 1000), data: [{ b64_json: image }] });
  }

  async function handleModelRequest(
    request: IncomingMessage,
    response: ServerResponse,
    modelsOnly: boolean,
    imagesOnly = false,
  ): Promise<void> {
    const bearer =
      request.headers.authorization?.match(/^Bearer (.+)$/)?.[1] ?? "";
    let modelClaims = localClaims;
    if (seltraBackend) {
      // A gateway-made call (no sandbox) carries a single-use internal token for the merchant's own session.
      const internalClaims = bearer && !modelsOnly && !imagesOnly ? internalModelCalls.take(bearer) : undefined;
      const tenantRuntime = internalClaims
        ? { claims: internalClaims }
        : bearer
          ? (tenantRuntimes?.getByModelToken(bearer) ??
            // The image tool authenticates with the tenant's engine key rather than the model token.
            (imagesOnly ? tenantRuntimes?.getByEngineApiKey(bearer) : undefined))
          : undefined;
      if (!tenantRuntime) {
        console.warn(
          JSON.stringify({
            event: "workspace_model_token_rejected",
            reason: bearer ? "TOKEN_MISMATCH" : "TOKEN_MISSING",
            path: request.url,
          }),
        );
        throw new HttpError(
          401,
          "UNAUTHORIZED",
          "Invalid workspace model token.",
        );
      }
      modelClaims = { ...tenantRuntime.claims, authType: "seltra" };
      try {
        await seltraBackend.assertEntitlement(tenantRuntime.claims);
      } catch (error) {
        if (error instanceof SeltraBackendError) {
          openAiError(response, error.status, error.code, error.message);
          return;
        }
        throw error;
      }
    } else if (!bearer || !safeEqual(bearer, modelToken)) {
      console.warn(
        JSON.stringify({
          event: "workspace_model_token_rejected",
          reason: bearer ? "TOKEN_MISMATCH" : "TOKEN_MISSING",
          path: request.url,
        }),
      );
      throw new HttpError(
        401,
        "UNAUTHORIZED",
        "Invalid workspace model token.",
      );
    }
    if (modelsOnly) {
      sendJson(response, 200, {
        object: "list",
        data: [
          config.AI_MODEL_DEFAULT,
          config.AI_MODEL_REASONING || config.AI_MODEL_DEFAULT,
          config.AI_MODEL_FAST || config.AI_MODEL_DEFAULT,
          config.AI_MODEL_VISION,
        ]
          .filter((id): id is string => Boolean(id))
          .map((id) => ({
            id,
            object: "model",
            created: 0,
            owned_by: "seltra",
          })),
      });
      return;
    }
    if (imagesOnly) {
      await handleImageRequest(request, response);
      return;
    }
    const bodyBytes = await readBody(request, MAX_MODEL_BODY_BYTES);
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(bodyBytes.toString("utf8")) as Record<string, unknown>;
    } catch {
      throw new HttpError(
        400,
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
      );
    }
    if (typeof body.model !== "string")
      throw new HttpError(400, "INVALID_REQUEST", "A model alias is required.");
    let mapping: {
      role: string;
      model: string;
      setting: string;
      contextWindow: number;
      maxOutputTokens: number;
    };
    try {
      mapping = roleForAlias(body.model, config);
    } catch (error) {
      const err = error as HttpError;
      openAiError(response, err.status, err.code, err.message);
      return;
    }
    if (!config.MODEL_API_KEY || !config.modelBaseUrl) {
      openAiError(
        response,
        503,
        "MODEL_PROVIDER_NOT_CONFIGURED",
        "Seltra model gateway: configure MODEL_API_KEY and MODEL_ACCOUNT_ID.",
      );
      return;
    }

    // Mode limit: Chat is free and runs on a small model, so a very long turn belongs in Build or Plan.
    if (mapping.role === "chat" && latestUserText(body.messages).length > CHAT_MESSAGE_MAX_CHARS) {
      openAiError(response, 400, "chat_message_too_long", "That message is too long for Chat. Shorten it, or send it in Plan or Build.");
      return;
    }
    // Tidy the model payload and flag instructions hidden in files, designs and tool results.
    body.messages = prepareMessages(body.messages);
    const inputTokensEstimate = estimatePromptTokens(body.messages, body.tools);
    if (mapping.role === "chat" && Array.isArray(body.messages)) {
      // Sizes only, never content: where a Chat call's tokens go (system prompt, tools, history, tool results).
      const messages = body.messages as Array<{ role?: string }>;
      const part = (role: string) => estimatePromptTokens(messages.filter((m) => m.role === role));
      console.log(JSON.stringify({
        event: "chat_request_shape",
        total: inputTokensEstimate,
        system: part("system"),
        tools: body.tools ? estimatePromptTokens([], body.tools) : 0,
        toolCount: Array.isArray(body.tools) ? body.tools.length : 0,
        user: part("user"),
        assistant: part("assistant"),
        toolResults: part("tool"),
        messages: messages.length,
      }));
    }
    const contextSafetyMargin = 512;
    const availableOutputTokens = Math.min(
      mapping.maxOutputTokens,
      mapping.contextWindow - inputTokensEstimate - contextSafetyMargin,
    );
    if (availableOutputTokens <= 0) {
      openAiError(
        response,
        400,
        "PROMPT_TOO_LONG",
        `Prompt too long for Seltra ${mapping.role} (${inputTokensEstimate} > ${mapping.contextWindow - contextSafetyMargin} tokens). Reduce the prompt or select a model with a larger context window.`,
      );
      return;
    }
    const requestedOutputTokens = Number(body.max_tokens);
    const requestedOutputCap =
      Number.isFinite(requestedOutputTokens) && requestedOutputTokens > 0
        ? Math.floor(requestedOutputTokens)
        : mapping.maxOutputTokens;
    body.max_tokens = Math.min(requestedOutputCap, availableOutputTokens);

    const claimsWorkspace = modelClaims.workspaceId;
    const runIdHeader = request.headers["x-seltra-run-id"];
    const explicitRunId =
      typeof runIdHeader === "string" && runIdHeader.length <= 128
        ? runIdHeader
        : undefined;
    const runId = explicitRunId ?? claimsWorkspace + "-" + utcDay();
    const state = budgetState(claimsWorkspace);
    const bucket = budgetBucket(state, runId);
    const requestTokens = inputTokensEstimate;
    const isChat = mapping.role === "chat";
    if (isChat && modelClaims.authType === "seltra") {
      // Chat mode is free to the merchant, so it is bounded per user instead of by credits.
      const limited = chatLimiter.take(modelClaims.sub, claimsWorkspace);
      if (limited) {
        openAiError(
          response,
          429,
          "chat_rate_limited",
          limited === "per_day"
            ? "You've reached today's Chat limit. It resets at midnight UTC; Build and Plan are still available."
            : "You're sending messages quickly. Please wait a few seconds and try again.",
        );
        return;
      }
    }
    // Too many calls at once (this workspace's share, or the gateway's total) is not refused: the call waits
    // its turn in modelQueue below.
    if (
      (explicitRunId !== undefined &&
        bucket.requests >= config.MODEL_MAX_REQUESTS_PER_RUN) ||
      state.day.requests >= config.MODEL_MAX_REQUESTS_PER_WORKSPACE
    ) {
      openAiError(
        response,
        429,
        "budget_exceeded",
        "Seltra request limit reached: maximum model requests.",
      );
      return;
    }
    if (
      explicitRunId !== undefined &&
      bucket.tokens + requestTokens > config.MODEL_MAX_TOKENS_PER_RUN
    ) {
      openAiError(
        response,
        429,
        "budget_exceeded",
        `Seltra run token budget exceeded (${bucket.tokens.toLocaleString()} estimated input tokens used; limit ${config.MODEL_MAX_TOKENS_PER_RUN.toLocaleString()}). Start a new run or raise MODEL_MAX_TOKENS_PER_RUN.`,
      );
      return;
    }
    const creditMetered = !isChat && modelClaims.authType === "seltra" && Boolean(seltraBackend && runBudgets);
    const workspaceTokenCap = workspaceDailyTokenCap(config.MODEL_MAX_TOKENS_PER_WORKSPACE, creditMetered);
    if (
      state.day.tokens + requestTokens >
      workspaceTokenCap
    ) {
      openAiError(
        response,
        429,
        "budget_exceeded",
        `Seltra workspace token budget exceeded (${state.day.tokens.toLocaleString()} estimated input tokens used; daily limit ${workspaceTokenCap.toLocaleString()}). Try again after the workspace budget resets.`,
      );
      return;
    }
    if (
      explicitRunId !== undefined &&
      Date.now() - bucket.startedAt > config.MODEL_MAX_WALL_CLOCK_SECONDS * 1000
    ) {
      openAiError(
        response,
        429,
        "budget_exceeded",
        "Seltra run wall-clock limit exceeded.",
      );
      return;
    }
    let usageReservation:
      | {
          reservationId: string;
          tenantId: string;
          workspaceId: string;
          userId: string;
          runId: string;
          role: "reasoning" | "default" | "fast" | "vision" | "image";
          maxTokensIn: number;
          maxTokensOut: number;
        }
      | undefined;
    let budgetTicket: Ticket | undefined;
    if (isChat) {
      // Free to the merchant: no credit hold. True cost is still recorded below.
    } else if (modelClaims.authType === "seltra" && seltraBackend && runBudgets) {
      try {
        budgetTicket = await runBudgets.begin(
          {
            tenantId: modelClaims.workspaceId,
            workspaceId: modelClaims.creditWorkspaceId ?? modelClaims.workspaceId,
            userId: modelClaims.sub,
            runId,
          },
          {
            role: creditRoleForGateway(mapping.role),
            estimatedTokensIn: inputTokensEstimate + contextSafetyMargin,
            maxTokensOut: Number(body.max_tokens),
          },
        );
      } catch (error) {
        const status =
          error instanceof RunBudgetError || (error instanceof SeltraBackendError && error.status < 500)
            ? (error as { status: number }).status
            : 503;
        const code =
          error instanceof RunBudgetError || error instanceof SeltraBackendError
            ? (error as { code: string }).code
            : "USAGE_RESERVATION_UNAVAILABLE";
        openAiError(
          response,
          status,
          code,
          status === 402
            ? // The Backend explains how many credits the build needs and what to do next.
              (error instanceof SeltraBackendError && /credits/i.test(error.message)
                ? error.message
                : "Your Seltra account has insufficient credits for this request.")
            : "Usage could not be reserved, so the model request was not sent. Please retry.",
        );
        return;
      }
    } else if (modelClaims.authType === "seltra" && seltraBackend) {
      usageReservation = {
        reservationId: usageReservationId(modelClaims.workspaceId, request),
        tenantId: modelClaims.workspaceId,
        workspaceId: modelClaims.creditWorkspaceId ?? modelClaims.workspaceId,
        userId: modelClaims.sub,
        runId,
        role: creditRoleForGateway(mapping.role),
        maxTokensIn: inputTokensEstimate + contextSafetyMargin,
        maxTokensOut: Number(body.max_tokens),
      };
      try {
        await seltraBackend.reserveUsage(usageReservation);
      } catch (error) {
        if (!(error instanceof SeltraBackendError) || error.status >= 500) {
          try {
            await seltraBackend.settleUsage({
              reservationId: usageReservation.reservationId,
              tenantId: usageReservation.tenantId,
              workspaceId: usageReservation.workspaceId,
              userId: usageReservation.userId,
              role: usageReservation.role,
              tokensIn: 0,
              tokensOut: 0,
              ok: false,
            });
          } catch (releaseError) {
            console.error(
              JSON.stringify({
                event: "usage_reservation_release_pending",
                reservationId: usageReservation.reservationId,
                workspaceId: usageReservation.tenantId,
                code:
                  releaseError instanceof SeltraBackendError
                    ? releaseError.code
                    : "USAGE_RELEASE_UNAVAILABLE",
              }),
            );
          }
        }
        const status =
          error instanceof SeltraBackendError && error.status < 500
            ? error.status
            : 503;
        const code =
          error instanceof SeltraBackendError
            ? error.code
            : "USAGE_RESERVATION_UNAVAILABLE";
        openAiError(
          response,
          status,
          code,
          status === 402
            ? "Your Seltra account has insufficient credits for this request."
            : "Usage could not be reserved, so the model request was not sent. Please retry.",
        );
        return;
      }
    }
    const statefulBucket = bucket;
    bucket.requests++;
    state.day.requests++;
    bucket.tokens += requestTokens;
    state.day.tokens += requestTokens;
    state.inFlight++;
    const startedAt = Date.now();
    const inputTokensGuess = requestTokens;
    const controller = new AbortController();
    request.once("aborted", () => controller.abort());
    response.once("close", () => {
      if (!response.writableEnded) controller.abort();
    });
    const streaming = body.stream === true;
    const upstreamBody = {
      ...body,
      model: mapping.model,
      ...(streaming && !body.stream_options
        ? { stream_options: { include_usage: true } }
        : {}),
    };
    let outputTokens = 0;
    let cachedInputTokens = 0;
    let estimated = true;
    let succeeded = false;
    let errorClass: string | undefined;
    let upstreamResponse: Response | undefined;
    let usedModel = mapping.model;
    const configuredFallbacks = (
      mapping.role === "builder"
        ? config.AI_MODEL_FALLBACKS
        : mapping.role === "chat"
          ? config.AI_MODEL_CHAT_FALLBACKS
          : ""
    )
      .split(",")
      .map((model) => model.trim())
      .filter((model) => model && model !== mapping.model);
    const toolFallbacks = new Set(
      (mapping.role === "chat" ? config.AI_MODEL_CHAT_FALLBACKS : config.AI_MODEL_TOOL_FALLBACKS)
        .split(",")
        .map((model) => model.trim())
        .filter(Boolean),
    );
    const toolCompatible = Array.isArray(body.tools) && body.tools.length
      ? configuredFallbacks.filter((model) => toolFallbacks.has(model))
      : configuredFallbacks;
    // Builds (and planner/fast calls that run on the builder model) and Chat are load balanced over a
    // pool; the pool's other members act as the first fallbacks, then the configured fallback list.
    const pool: PoolMember[] =
      mapping.role === "chat"
        ? chatPool
        : mapping.model === config.AI_MODEL_DEFAULT && ["builder", "planner", "fast"].includes(mapping.role)
          ? builderPool
          : [];
    const poolRefs = pool.map((member) => member.ref);
    const balanced = pool.length > 0 && poolRefs.includes(mapping.model);
    // Never silently fall back to a dearer model (MODEL_FALLBACK_MAX_PRICE_RATIO, default 1).
    const priced = affordableFallbacks(
      mapping.model,
      [...(balanced ? poolRefs : []), ...toolCompatible].filter((model) => model !== mapping.model),
      config.MODEL_FALLBACK_MAX_PRICE_RATIO,
    );
    const compatibleFallbacks = priced.allowed.filter((model, index, models) => models.indexOf(model) === index);
    const balancerKey = mapping.role === "chat" ? undefined : `${claimsWorkspace}:${runId}`;
    // Tokens this call may use, for per-minute token budgets (Groq free tier: 8k/min per model). Groq
    // checks input plus the output allowance before running a request, so the whole allowance is
    // reserved (Chat's is 1,024); the real count replaces it once the call returns.
    const balancerTokens = inputTokensEstimate + Math.min(Number(body.max_tokens) || 0, 4_096);
    const routable = (model: string) => {
      const provider = parseModelRef(model).provider;
      return providerConfigured(provider) && spendGuard.allows(provider);
    };
    // A request with an image (an attached screenshot or an imported Figma render) only goes to models that read
    // images; the vision model is the last resort so it is never refused outright.
    const imageInput = hasImageInput((body as { messages?: unknown }).messages);
    let candidateModels = [mapping.model, ...compatibleFallbacks, ...(imageInput && config.AI_MODEL_VISION ? [config.AI_MODEL_VISION] : [])]
      .filter((model, index, models) => models.indexOf(model) === index)
      .filter((model) => !imageInput || acceptsImages(model))
      .filter(routable);
    // Every candidate (pool members and fallbacks) gets its own limits, so a model whose per-minute token
    // budget or context cannot hold this prompt is never chosen.
    const usableModels = candidateModels;
    const members = usableModels.map(
      (model) => pool.find((member) => member.ref === model) ?? parsePool(model)[0],
    );
    const orderByHeadroom = () => {
      if (!balanced) return usableModels;
      const ordered = balancer.order(members, {
        stickyKey: balancerKey,
        tokens: balancerTokens,
        contextNeeded: inputTokensEstimate + contextSafetyMargin,
      });
      // Every configured limit says the prompt is too big: still send it and let the provider decide.
      return ordered.length ? ordered : usableModels;
    };
    candidateModels = orderByHeadroom();
    if (mapping.role === "chat") {
      // Model names and counts only: why a Chat call went where it did.
      console.log(JSON.stringify({
        event: "chat_route",
        primary: mapping.model,
        candidates: candidateModels,
        priceDropped: priced.dropped,
        reservedTokens: balancerTokens,
      }));
    }
    if (!candidateModels.length) {
      state.inFlight = Math.max(0, state.inFlight - 1);
      if (budgetTicket && runBudgets)
        runBudgets.end(budgetTicket, { tokensIn: 0, tokensOut: 0, cachedTokensIn: 0, ok: false });
      if (usageReservation && seltraBackend)
        await seltraBackend
          .settleUsage({ reservationId: usageReservation.reservationId, tenantId: usageReservation.tenantId, workspaceId: usageReservation.workspaceId, userId: usageReservation.userId, role: usageReservation.role, tokensIn: 0, tokensOut: 0, ok: false })
          .catch(() => undefined);
      console.error(JSON.stringify({ event: "model_route_unavailable", role: mapping.role, model: mapping.model, spend: spendGuard.snapshot() }));
      openAiError(
        response,
        503,
        "ai_capacity_paused",
        "Seltra AI is temporarily paused for maintenance. Your credits were not used; please try again later.",
      );
      return;
    }
    // While a call waits, a streaming caller is kept connected with SSE comments, which parsers ignore.
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const keepWaitingCallerConnected = () => {
      if (!streaming || heartbeat) return;
      heartbeat = setInterval(() => {
        if (response.destroyed || response.writableEnded) return;
        if (!response.headersSent)
          response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        response.write(": queued\n\n");
      }, 5_000);
    };
    const stopHeartbeat = () => {
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = undefined;
    };
    let releaseSlot: (() => void) | undefined;
    let endStall: (() => void) | undefined;
    try {
      let lastError: unknown;
      const waitingSince = Date.now();
      releaseSlot = await modelQueue.acquire({
        key: claimsWorkspace,
        signal: controller.signal,
        maxWaitMs: config.MODEL_QUEUE_MAX_WAIT_MS,
        ready: balanced
          ? () => members.some((member) => (!member.tpm || balancerTokens <= member.tpm) && balancer.headroom(member, balancerTokens) >= 0)
            // Nothing can ever hold this prompt by the configured limits: let the provider decide.
            || members.every((member) => member.tpm !== undefined && balancerTokens > member.tpm)
          : undefined,
        onWait: keepWaitingCallerConnected,
      });
      for (let round = 0; ; round++) {
      try {
      candidateModels = orderByHeadroom();
      for (const [candidateIndex, candidateModel] of candidateModels.entries()) {
        const candidateContext = modelContextWindow(
          candidateModel,
          mapping.contextWindow,
        );
        const candidateOutput = Math.min(
          mapping.maxOutputTokens,
          candidateIndex === 0
            ? candidateContext - inputTokensEstimate - contextSafetyMargin
            : Math.min(
                config.SELTRA_BUILDER_FALLBACK_MAX_OUTPUT_TOKENS,
                candidateContext - inputTokensEstimate - contextSafetyMargin,
              ),
        );
        if (candidateOutput <= 0) continue;
        const candidateRef = parseModelRef(candidateModel);
        const candidateBody = {
          ...upstreamBody,
          messages: messagesForProvider(candidateRef.provider, (upstreamBody as { messages?: unknown }).messages),
          model: candidateRef.model,
          max_tokens: Math.min(requestedOutputCap, candidateOutput),
        };
        const endpoint = providerEndpoint(candidateRef.provider);
        const upstreamBase = endpoint.base;
        const upstreamKey = endpoint.key;
        if (balanced) balancer.record(candidateModel, balancerTokens, balancerKey);
        const breaker = breakerRegistry.get(candidateRef.key);
        let candidateError: unknown;
        const maxAttempts =
          candidateIndex === 0 && compatibleFallbacks.length > 0 ? 1 : 3;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          try {
            upstreamResponse = await breaker.execute(
              async () => {
                const attemptController = new AbortController();
                const forwardAbort = () => attemptController.abort();
                controller.signal.addEventListener("abort", forwardAbort, { once: true });
                const firstByteTimer = setTimeout(() => {
                  console.warn(JSON.stringify({ event: "model_first_byte_timeout", model: candidateModel, afterMs: MODEL_FIRST_BYTE_TIMEOUT_MS }));
                  attemptController.abort();
                }, MODEL_FIRST_BYTE_TIMEOUT_MS);
                let result: Response;
                try {
                  result = await fetch(
                    upstreamBase.replace(/\/+$/, "") + "/chat/completions",
                    {
                      method: "POST",
                      headers: {
                        authorization: "Bearer " + upstreamKey,
                        "content-type": "application/json",
                        accept: streaming
                          ? "text/event-stream"
                          : "application/json",
                      },
                      body: JSON.stringify(candidateBody),
                      signal: attemptController.signal,
                    },
                  );
                } finally {
                  clearTimeout(firstByteTimer);
                }
                if (!result.ok) {
                  if (result.status === 429) balancer.cooldown(candidateModel, result.headers.get("retry-after"));
                  const providerBody = await result.text().catch(() => "");
                  const details = providerErrorDetails(providerBody);
                  const detail =
                    details.code || details.message
                      ? ` ${endpoint.label}${details.code ? ` ${details.code}` : ""}: ${details.message ?? "request rejected"}`
                      : "";
                  const failure = new Error(
                    statusMessage(result.status, mapping.role, candidateModel) +
                      detail,
                  );
                  Object.assign(failure, {
                    status: result.status,
                    providerCode: details.code,
                    retryAfter: result.headers.get("retry-after"),
                  });
                  throw failure;
                }
                return result;
              },
              (error) => {
                const status = (error as { status?: number }).status ?? 0;
                return status === 429 || status >= 500 || status === 0
                  ? "retryable"
                  : status >= 400 && status <= 404
                    ? "config"
                    : "client_error";
              },
            );
            usedModel = candidateModel;
            break;
          } catch (error) {
            candidateError = error;
            lastError = error;
            const status = (error as { status?: number }).status ?? 0;
            const retryable = status === 429 || status >= 500 || status === 0;
            if (
              !retryable ||
              attempt === maxAttempts - 1 ||
              controller.signal.aborted
            )
              break;
            await new Promise((resolve) =>
              setTimeout(
                resolve,
                80 + Math.floor(Math.random() * 160) * (attempt + 1),
              ),
            );
          }
        }
        if (upstreamResponse) break;
        // A tripped circuit and a network failure carry no HTTP status: both must move to the next model.
        const status = candidateError instanceof CircuitOpenError
          ? 503
          : ((candidateError as { status?: number } | undefined)?.status ?? 0);
        const canFailOver =
          status === 429 ||
          status === 400 ||
          status === 403 ||
          status === 404 ||
          (typeof status === "number" && status >= 500) ||
          status === 0;
        if (
          !canFailOver ||
          candidateIndex === candidateModels.length - 1 ||
          controller.signal.aborted
        )
          throw candidateError ?? lastError;
        const nextModel = candidateModels[candidateIndex + 1];
        console.warn(
          JSON.stringify({
            event: "model_fallback",
            role: mapping.role,
            from: candidateModel,
            to: nextModel,
            status,
            providerCode: (candidateError as { providerCode?: unknown })
              ?.providerCode,
            // The provider's own rejection text (status line and error message, never the request).
            detail: String((candidateError as Error | undefined)?.message ?? "").slice(0, 300),
          }),
        );
      }
      if (!upstreamResponse)
        throw lastError ?? new Error("Model provider did not respond.");
      break;
      } catch (error) {
        // Every model refused. Busy (429, 503, tripped circuit) waits as long as the queue allows; other
        // server and network faults get a few more rounds; a rejected request is not worth repeating.
        const status = error instanceof CircuitOpenError ? 503 : ((error as { status?: number }).status ?? 0);
        const busy = status === 429 || status === 503;
        const transient = (status === 0 || status >= 500) && round < 2;
        if ((!busy && !transient) || controller.signal.aborted) throw error;
        if (Date.now() - waitingSince >= config.MODEL_QUEUE_MAX_WAIT_MS) throw new QueueTimeoutError();
        endStall ??= modelQueue.stall(claimsWorkspace);
        keepWaitingCallerConnected();
        const delayMs = Math.min(20_000, 2_000 * 2 ** Math.min(round, 4));
        console.warn(JSON.stringify({ event: "model_queue_retry", role: mapping.role, round: round + 1, status, delayMs, ...modelQueue.snapshot() }));
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, delayMs);
          controller.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
        });
        if (controller.signal.aborted) throw error;
      }
      }
      stopHeartbeat();
      endStall?.();
      endStall = undefined;
      const upstreamUsage = (value: unknown) => {
        if (!value || typeof value !== "object") return;
        const usage = (value as { usage?: Record<string, unknown> }).usage;
        if (!usage) return;
        const input = Number(usage.prompt_tokens ?? usage.input_tokens);
        const output = Number(usage.completion_tokens ?? usage.output_tokens);
        const cached = Number(
          (usage.prompt_tokens_details as Record<string, unknown> | undefined)
            ?.cached_tokens ??
            usage.cached_input_tokens ??
            0,
        );
        if (Number.isFinite(input) && Number.isFinite(output)) {
          estimated = false;
          outputTokens = output;
          cachedInputTokens = Number.isFinite(cached) ? cached : 0;
          (
            statefulBucket as UsageBucket & { reportedInput?: number }
          ).reportedInput = input;
        }
      };
      if (streaming) {
        // Already sent when the caller waited in the queue.
        if (!response.headersSent)
          response.writeHead(upstreamResponse.status, {
            "content-type":
              upstreamResponse.headers.get("content-type") ?? "text/event-stream",
            "cache-control": "no-cache",
            connection: "keep-alive",
          });
        const reader = upstreamResponse.body?.getReader();
        if (!reader) throw new Error("Provider stream was empty.");
        const decoder = new TextDecoder();
        let pending = "";
        let outputChars = 0;
        while (true) {
          let idleTimer: ReturnType<typeof setTimeout> | undefined;
          const chunk = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) => {
              idleTimer = setTimeout(() => {
                console.warn(JSON.stringify({ event: "model_stream_idle_timeout", afterMs: MODEL_STREAM_IDLE_TIMEOUT_MS }));
                controller.abort();
                void reader.cancel().catch(() => undefined);
                reject(new Error("Seltra model gateway: the model stopped responding mid-stream."));
              }, MODEL_STREAM_IDLE_TIMEOUT_MS);
            }),
          ]).finally(() => clearTimeout(idleTimer));
          const { done, value } = chunk;
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          outputChars += text.length;
          pending += text;
          const blocks = pending.split(/\r?\n\r?\n/);
          pending = blocks.pop() ?? "";
          for (const block of blocks) {
            const data = block
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim())
              .join("\n");
            if (!data || data === "[DONE]") continue;
            try {
              upstreamUsage(JSON.parse(data));
            } catch {
              /* pass non-JSON SSE data unchanged */
            }
          }
          if (!response.destroyed) response.write(value);
        }
        outputTokens ||= Math.ceil(outputChars / 4);
        if (!response.destroyed) response.end();
      } else {
        const value = (await Promise.race([
          upstreamResponse.json(),
          new Promise<never>((_, reject) =>
            setTimeout(() => {
              controller.abort();
              reject(new Error("Seltra model gateway: the model response never finished."));
            }, MODEL_JSON_TIMEOUT_MS).unref(),
          ),
        ])) as Record<string, unknown>;
        upstreamUsage(value);
        if (estimated)
          outputTokens = tokenCount(
            (value.choices as Array<{ message?: unknown }> | undefined)?.[0]
              ?.message,
          );
        sendJson(response, upstreamResponse.status, value);
      }
      succeeded = true;
    } catch (error) {
      const status =
        error instanceof CircuitOpenError || error instanceof QueueTimeoutError
          ? 503
          : ((error as { status?: number }).status ?? 502);
      const retryAfter = Number((error as { retryAfter?: string }).retryAfter);
      const message =
        error instanceof CircuitOpenError
          ? "Seltra model gateway is temporarily unavailable while the provider circuit recovers. Retry shortly."
          : status === 401
            ? "Model key rejected. Check MODEL_API_KEY and try again."
            : status === 404
              ? `Model not found: ${mapping.model}. Check ${mapping.setting} in .env.web and rerun npm run web:dev.`
              : status === 429
                ? "Rate limited, retry in " +
                  (Number.isFinite(retryAfter) && retryAfter > 0
                    ? Math.ceil(retryAfter)
                    : 1) +
                  "s."
                : (error as Error).message || "Model provider request failed.";
      errorClass =
        status === 401 || status === 403 || status === 404
          ? "config"
          : status === 400
            ? "client_error"
            : "retryable";
      if (response.headersSent && !response.destroyed) {
        // The stream had already started (200 sent), so a JSON error can no longer be sent. Doing nothing left the
        // connection open and the agent saw a stream that just stopped: the turn ended with no message and no file written
        // while the run was reported as completed. Send an error event, then cut the connection so the caller sees a failure.
        try {
          response.write(`data: ${JSON.stringify({ error: { message, type: "seltra_error", code: "provider_stream_error" } })}\n\n`);
        } catch {
          /* the socket may already be gone */
        }
        response.destroy(new Error(message));
      } else if (!response.destroyed)
        openAiError(
          response,
          status === 503 ? 503 : status >= 400 && status < 500 ? status : 502,
          error instanceof CircuitOpenError
            ? "circuit_open"
            : errorClass === "config"
              ? "provider_config_error"
              : "provider_error",
          message,
        );
    } finally {
      stopHeartbeat();
      endStall?.();
      releaseSlot?.();
      state.inFlight = Math.max(0, state.inFlight - 1);
      const reportedInput = (
        statefulBucket as UsageBucket & { reportedInput?: number }
      ).reportedInput;
      const inputTokens = reportedInput ?? inputTokensGuess;
      const actualTotal = inputTokens + outputTokens;
      statefulBucket.tokens += Math.max(0, actualTotal - inputTokensGuess);
      state.day.tokens += Math.max(0, actualTotal - inputTokensGuess);
      const usage: UsageEvent = {
        workspaceId: claimsWorkspace,
        role: mapping.role,
        model: usedModel,
        inputTokens,
        outputTokens,
        cachedInputTokens,
        ok: succeeded,
        errorClass,
        latencyMs: Date.now() - startedAt,
        runId,
        estimated,
        createdAt: new Date().toISOString(),
      };
      // True provider cost at list price, recorded even for free Chat and fallbacks.
      const callUsd = callCostUsd(usedModel, inputTokens, cachedInputTokens, outputTokens);
      spendGuard.record(parseModelRef(usedModel).provider, callUsd);
      if (balanced && succeeded && !estimated && inputTokens + outputTokens > 0) {
        // Replace the up-front estimate with what the provider counted. Groq does not count cached input
        // against its per-minute budget, so a follow-up Chat step that reuses the prompt costs little.
        const countsCached = parseModelRef(usedModel).provider !== "groq";
        balancer.adjustTokens(
          usedModel,
          balancerTokens,
          inputTokens - (countsCached ? 0 : cachedInputTokens) + outputTokens,
        );
      }
      console.info(
        JSON.stringify({
          event: "model_call_cost",
          role: mapping.role,
          model: usedModel,
          fallback: usedModel !== mapping.model,
          ok: succeeded,
          inputTokens,
          cachedInputTokens,
          outputTokens,
          usd: Number(callUsd.toFixed(6)),
          latencyMs: usage.latencyMs,
        }),
      );
      if (budgetTicket && runBudgets) {
        runBudgets.end(budgetTicket, {
          tokensIn: inputTokens,
          tokensOut: outputTokens,
          cachedTokensIn: Math.min(inputTokens, Math.max(0, Math.floor(cachedInputTokens))),
          ok: succeeded,
        });
      }
      if (usageReservation && seltraBackend) {
        try {
          await seltraBackend.settleUsage({
            reservationId: usageReservation.reservationId,
            tenantId: usageReservation.tenantId,
            workspaceId: usageReservation.workspaceId,
            userId: usageReservation.userId,
            role: usageReservation.role,
            tokensIn: inputTokens,
            tokensOut: outputTokens,
            // Never more than the input, and never negative: the Backend rejects anything else.
            cachedTokensIn: Math.min(
              inputTokens,
              Math.max(0, Math.floor(cachedInputTokens)),
            ),
            ok: succeeded,
          });
        } catch (error) {
          console.error(
            JSON.stringify({
              event: "usage_settlement_pending",
              reservationId: usageReservation.reservationId,
              workspaceId: usageReservation.tenantId,
              runId,
              code:
                error instanceof SeltraBackendError
                  ? error.code
                  : "USAGE_SETTLEMENT_UNAVAILABLE",
              status:
                error instanceof SeltraBackendError
                  ? error.status
                  : undefined,
            }),
          );
        }
      }
      await store.appendUsage(usage).catch(() => undefined);
    }
  }

  async function route(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = new URL(request.url ?? "/", "http://gateway.invalid");
    const isPrimaryHost = primaryHost(request, config);
    if (isPrimaryHost) {
      const corsHeaders = corsHeadersForOrigin(
        request.headers.origin,
        config.allowedOrigins,
      );
      if (corsHeaders) {
        for (const [name, value] of Object.entries(corsHeaders))
          response.setHeader(name, value);
      }
      if (request.method === "OPTIONS") {
        checkOrigin(request);
        response.writeHead(204);
        response.end();
        return;
      }
    }
    if (request.method === "GET" && url.pathname === "/healthz") {
      sendJson(response, 200, { ok: true });
      return;
    }
    if (!isPrimaryHost) {
      const host = (request.headers.host ?? "").split(":")[0].toLowerCase();
      const suffix = "." + config.PREVIEW_BASE_DOMAIN.toLowerCase();
      if (!host.endsWith(suffix))
        throw new HttpError(404, "NOT_FOUND", "Not found.");
      const label = host.slice(0, -suffix.length);
      const previewSession = await validatePreviewAccess(
        request,
        response,
        label,
      );
      if (!previewSession) {
        if (response.writableEnded) return;
        throw new HttpError(
          401,
          "PREVIEW_TOKEN_REQUIRED",
          "Preview access token is missing or expired.",
        );
      }
      const lastGoodTarget = parseLastGoodLabel(label);
      if (lastGoodTarget) {
        // The last-known-good build, straight from R2: no sandbox is woken or needed. Same auth as the live preview.
        if (
          !lastGood ||
          previewSession.authType !== "seltra" ||
          previewSession.coreWorkspaceKey !== lastGoodTarget.workspaceKey
        )
          throw new HttpError(404, "PREVIEW_NOT_FOUND", "Preview not found.");
        if (request.method !== "GET" && request.method !== "HEAD")
          throw new HttpError(405, "METHOD_NOT_ALLOWED", "This saved preview is read-only.");
        const file = await lastGood.file(lastGoodTarget.workspaceKey, lastGoodTarget.appId, url.pathname);
        response.removeHeader("X-Frame-Options");
        const refreshedCookie = previewCookieRefreshes.get(request);
        if (refreshedCookie) response.setHeader("Set-Cookie", refreshedCookie);
        if (!file) throw new HttpError(404, "PREVIEW_NOT_FOUND", "This saved preview has no such file.");
        response.writeHead(200, {
          "content-type": file.type,
          "content-length": String(file.body.length),
          // Hashed assets never change; the page itself is re-read so a newer saved version shows on refresh.
          "cache-control": file.immutable ? "private, max-age=31536000, immutable" : "private, no-cache",
          "x-seltra-preview": "last-good",
          "x-seltra-source-sha": file.sourceSha.slice(0, 12),
        });
        response.end(request.method === "HEAD" ? undefined : file.body);
        return;
      }
      const upstream = await resolvePreviewPort(label, previewSession);
      if (upstream.kind === "remote") {
        // Rewrite onto the signed sandbox preview route; sign the final path + query.
        request.url =
          upstream.pathPrefix +
          ((request.url ?? "/").startsWith("/") ? request.url : "/" + request.url);
        previewProxy.web(request, response, {
          target: upstream.origin,
          changeOrigin: true,
          secure: true,
          headers: upstream.sign(
            request.method ?? "GET",
            upstream.origin + request.url,
          ),
          proxyTimeout: 120_000,
        });
        return;
      }
      previewProxy.web(request, response, {
        target: "http://127.0.0.1:" + upstream.port,
        headers: { host: upstream.host },
        proxyTimeout: 120_000,
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/healthz") {
      sendJson(response, 200, { ok: true });
      return;
    }
    if (url.pathname === "/login" && request.method === "GET") {
      response.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
      );
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      const iconPath = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../assets/icon/seltra-mark.png",
      );
      const iconDataUrl =
        "data:image/png;base64," +
        (await fs.readFile(iconPath)).toString("base64");
      response.end(renderLoginPage(iconDataUrl, url.searchParams.has("error")));
      return;
    }
    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      checkOrigin(request);
      const ip = request.socket.remoteAddress ?? "unknown";
      const recent = (failedLogins.get(ip) ?? []).filter(
        (at) => at > Date.now() - FAILURE_WINDOW_MS,
      );
      if (recent.length >= 5)
        throw new HttpError(
          429,
          "RATE_LIMITED",
          "Too many failed sign-in attempts. Try again in one minute.",
        );
      const bytes = await readBody(request, 16 * 1024);
      let email = "";
      let password = "";
      let formPost = false;
      const contentType = request.headers["content-type"] ?? "";
      if (contentType.includes("application/json")) {
        try {
          const body = JSON.parse(bytes.toString("utf8")) as Record<
            string,
            unknown
          >;
          email = String(body.email ?? "");
          password = String(body.password ?? "");
        } catch {
          throw new HttpError(
            400,
            "INVALID_REQUEST",
            "Login body must be valid JSON.",
          );
        }
      } else {
        formPost = true;
        const body = new URLSearchParams(bytes.toString("utf8"));
        email = body.get("email") ?? "";
        password = body.get("password") ?? "";
      }
      if (
        email.toLowerCase() !== config.GATEWAY_ADMIN_EMAIL.toLowerCase() ||
        !safeEqual(password, config.GATEWAY_ADMIN_PASSWORD)
      ) {
        recent.push(Date.now());
        failedLogins.set(ip, recent);
        if (formPost) {
          response.writeHead(303, { location: "/login?error=1" });
          response.end();
          return;
        }
        throw new HttpError(
          401,
          "INVALID_CREDENTIALS",
          "Email or password is incorrect.",
        );
      }
      failedLogins.delete(ip);
      const token = await new SignJWT({
        email: config.GATEWAY_ADMIN_EMAIL,
        workspaceId: workspace.workspaceId,
      })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject("dev-admin")
        .setIssuedAt()
        .setExpirationTime("12h")
        .sign(jwtSecret);
      response.setHeader("Set-Cookie", await sessionCookie(token, request));
      if (formPost) {
        response.writeHead(303, { location: "/" });
        response.end();
        return;
      }
      sendJson(response, 200, {
        ok: true,
        user: { id: "dev-admin", email: config.GATEWAY_ADMIN_EMAIL },
        workspace,
      });
      return;
    }
    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      checkOrigin(request);
      response.setHeader(
        "Set-Cookie",
        COOKIE_NAME +
          "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" +
          (isHttpsRequest(request) ? "; Secure" : ""),
      );
      sendJson(response, 200, { ok: true });
      return;
    }
    if (url.pathname.startsWith("/v1/")) {
      if (request.method === "GET" && url.pathname === "/v1/models") {
        await handleModelRequest(request, response, true);
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname === "/v1/chat/completions"
      ) {
        await handleModelRequest(request, response, false);
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname === "/v1/images/generations"
      ) {
        await handleModelRequest(request, response, false, true);
        return;
      }
      throw new HttpError(404, "NOT_FOUND", "Not found.");
    }
    if ((url.pathname === "/internal/workspaces/destroy" || url.pathname === "/internal/workspaces/revoke") && request.method === "POST") {
      // Called by the Backend (workspace-cleanup.ts) when a store is deleted or its access is revoked. These routes
      // were lost with the V4 gateway, so every cleanup answered 401 and sandboxes of deleted stores were never retired.
      const secret = request.headers["x-core-service-secret"];
      if (!config.CORE_SERVICE_SECRET || typeof secret !== "string" || !safeEqual(secret, config.CORE_SERVICE_SECRET))
        throw new HttpError(401, "UNAUTHORIZED", "Service authentication is required.");
      let body: { workspaceKey?: unknown; caller?: unknown; traceId?: unknown; workspaceIds?: unknown };
      try {
        body = JSON.parse((await readBody(request, 256 * 1024)).toString("utf8") || "{}");
      } catch {
        throw new HttpError(400, "INVALID_REQUEST", "A JSON body is required.");
      }
      if (url.pathname === "/internal/workspaces/destroy") {
        const workspaceKey = typeof body.workspaceKey === "string" ? body.workspaceKey : "";
        if (!/^[a-f0-9]{12}$/.test(workspaceKey)) throw new HttpError(400, "INVALID_REQUEST", "A valid workspaceKey is required.");
        const caller = typeof body.caller === "string" ? body.caller.slice(0, 64) : "backend";
        const traceId = typeof body.traceId === "string" && /^[a-f0-9-]{36}$/i.test(body.traceId) ? body.traceId : undefined;
        const released = tenantRuntimes?.releaseWorkspaces((runtime) => runtime.workspaceKey === workspaceKey, "destroyed") ?? 0;
        try {
          await executionProvider.destroyWorkspace?.(workspaceKey, { caller, ...(traceId ? { traceId } : {}), reason: "destroy" });
        } catch (error) {
          console.warn(JSON.stringify({ event: "workspace_destroy_failed", workspaceKey, caller, message: error instanceof Error ? error.message.slice(0, 160) : "unknown" }));
          throw new HttpError(502, "WORKSPACE_DESTROY_FAILED", "The sandbox could not be destroyed.");
        }
        console.info(JSON.stringify({ event: "workspace_destroyed", workspaceKey, caller, releasedSlots: released }));
        sendJson(response, 200, { destroyed: true });
        return;
      }
      const ids = Array.isArray(body.workspaceIds) ? body.workspaceIds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 128) : [];
      if (!ids.length || ids.length > 1000) throw new HttpError(400, "INVALID_REQUEST", "Between 1 and 1000 workspaceIds are required.");
      const revoked = new Set(ids);
      const released = tenantRuntimes?.releaseWorkspaces((runtime) => revoked.has(runtime.claims.workspaceId), "revoked") ?? 0;
      for (const [key, session] of [...resumableSessions]) {
        if (!revoked.has(key.slice(key.indexOf(":") + 1))) continue;
        clearTimeout(session.timer);
        resumableSessions.delete(key);
        sessionOwners.delete(session.runtimeSessionId);
      }
      console.info(JSON.stringify({ event: "workspace_access_revoked", count: ids.length, releasedSlots: released }));
      sendJson(response, 200, { revoked: ids.length });
      return;
    }
    if (url.pathname === "/ops/usage" && request.method === "GET") {
      // Operator-only cost and speed report. Same secret as the other ops routes, never a merchant session.
      const secret = request.headers["x-seltra-ops-secret"];
      if (!config.CORE_SERVICE_SECRET || typeof secret !== "string" || !safeEqual(secret, config.CORE_SERVICE_SECRET) || !store.usageSince)
        throw new HttpError(404, "NOT_FOUND", "Not found.");
      const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 7));
      const report = usageReport(await store.usageSince(new Date(Date.now() - days * 86_400_000)));
      if (url.searchParams.get("format") === "html") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        response.end(usageReportHtml(report, days));
      } else sendJson(response, 200, report);
      return;
    }
    if (url.pathname.startsWith("/ops/publish/")) {
      // Operator-only: moves live Vercel-hosted sites to Cloudflare hosting, one address at a time. Authenticated
      // with the core service secret (never a merchant session) and disabled unless Cloudflare hosting is active.
      const secret = request.headers["x-seltra-ops-secret"];
      if (!publishOrchestrator || publishOrchestrator.provider !== "cloudflare" || !config.CORE_SERVICE_SECRET || typeof secret !== "string" || !safeEqual(secret, config.CORE_SERVICE_SECRET))
        throw new HttpError(404, "NOT_FOUND", "Not found.");
      const slug = url.searchParams.get("slug")?.trim().toLowerCase() ?? "";
      if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug)) throw new HttpError(400, "INVALID_REQUEST", "A valid slug is required.");
      try {
        if (url.pathname === "/ops/publish/migrate" && request.method === "POST") { sendJson(response, 202, await publishOrchestrator.migrate(slug, { force: url.searchParams.get("force") === "1" })); return; }
        if (url.pathname === "/ops/publish/migrate" && request.method === "GET") { sendJson(response, 200, publishOrchestrator.migrationStatus(slug) ?? { slug, state: "unknown" }); return; }
      } catch (error) {
        if (error instanceof PublishFailure) throw new HttpError(422, error.code, error.message);
        if (error instanceof SeltraBackendError) throw new HttpError(error.status, error.code, error.message);
        throw error;
      }
      throw new HttpError(404, "NOT_FOUND", "Not found.");
    }
    if (url.pathname.startsWith("/api/")) {
      const claims = await authenticate(request);
      if (!claims)
        throw new HttpError(401, "UNAUTHORIZED", "Authentication is required.");
      if (url.pathname === "/api/preview/open-link" && request.method === "POST") {
        // Mints a single-use link to this merchant's own preview (see issuePreviewHandoffToken).
        let target: URL;
        try {
          const body = JSON.parse((await readBody(request, 4 * 1024)).toString("utf8")) as { url?: unknown };
          target = new URL(String(body.url ?? ""));
        } catch {
          throw new HttpError(400, "INVALID_REQUEST", "A preview URL is required.");
        }
        const suffix = "." + config.PREVIEW_BASE_DOMAIN.toLowerCase();
        const host = target.hostname.toLowerCase();
        const label = host.endsWith(suffix) ? host.slice(0, -suffix.length) : "";
        const owned = claims.coreWorkspaceKey
          ? /^[a-f0-9]{12,128}$/i.test(claims.coreWorkspaceKey) && new RegExp(`^ws-${claims.coreWorkspaceKey}-app-[1-9][0-9]{0,14}$`).test(label)
          : /^app-[1-9]\d{0,14}$/.test(label);
        if (!owned) throw new HttpError(403, "PREVIEW_FORBIDDEN", "That preview does not belong to this workspace.");
        target.searchParams.delete("preview_token");
        target.searchParams.set("preview_token", await issuePreviewHandoffToken(label, claims));
        sendJson(response, 200, { url: target.toString() });
        return;
      }
      if (url.pathname === "/api/auth/me" && request.method === "GET") {
        sendJson(response, 200, {
          user: { id: claims.sub, email: claims.email },
          workspace:
            claims.authType === "seltra"
              ? { workspaceId: claims.workspaceId, userId: claims.sub }
              : workspace,
        });
        return;
      }
      if (url.pathname === "/api/usage/summary" && request.method === "GET") {
        sendJson(response, 200, await usageSummary(claims));
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD")
        checkOrigin(request);
      if (url.pathname === "/api/preview/last-good" && request.method === "GET") {
        // Where the merchant can see this app's last-known-good build right now (no sandbox involved).
        const appId = Number(url.searchParams.get("appId"));
        if (!Number.isSafeInteger(appId) || appId < 1) throw new HttpError(400, "APP_ID_INVALID", "A valid app id is required.");
        if (!lastGood || claims.authType !== "seltra" || !claims.coreWorkspaceKey) {
          sendJson(response, 200, { available: false, reason: "not_configured" });
          return;
        }
        const current = await lastGood.current(claims.coreWorkspaceKey, appId);
        if (!current) {
          sendJson(response, 200, { available: false, reason: "none_saved" });
          return;
        }
        const label = lastGoodLabel(claims.coreWorkspaceKey, appId);
        const port = config.previewPort === undefined ? "" : `:${config.previewPort}`;
        const previewUrl = new URL(`${config.previewScheme}://${label}.${config.PREVIEW_BASE_DOMAIN}${port}/`);
        previewUrl.searchParams.set("preview_token", await issuePreviewToken(label, claims));
        sendJson(response, 200, {
          available: true,
          url: previewUrl.toString(),
          sourceSha: current.pointer.sourceSha,
          createdAt: current.pointer.createdAt,
        });
        return;
      }
      if (url.pathname === "/api/runtime/warm" && request.method === "POST") {
        // Start (or find) this workspace's sandbox without waiting for it, so a project the user is
        // about to open does not pay the cold start after the click. Allocation is idempotent per
        // workspace, so repeated warm calls never create a second sandbox.
        const startedAt = Date.now();
        void runtimeFor(claims, "restore").then(
          () => console.info(JSON.stringify({ event: "runtime_warm_ready", elapsedMs: Date.now() - startedAt })),
          (error: unknown) => console.warn(JSON.stringify({ event: "runtime_warm_failed", message: error instanceof Error ? error.message.slice(0, 160) : "unknown" })),
        );
        sendJson(response, 202, { ok: true, warming: true });
        return;
      }
      if (url.pathname === "/api/workspace/sync-now" && request.method === "POST") {
        // The dashboard asks for this before it marks a build finished. In v5 the workspace lives in its sandbox and
        // durability (GitHub save + R2 snapshot) is what makes it safe, so "sync now" is a confirmed save.
        let body: { runId?: unknown } = {};
        try { body = JSON.parse((await readBody(request, 4 * 1024)).toString("utf8") || "{}") as typeof body; }
        catch { throw new HttpError(400, "INVALID_REQUEST", "A valid workspace sync request is required."); }
        if (body.runId !== undefined && (typeof body.runId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.runId)))
          throw new HttpError(400, "INVALID_REQUEST", "The workspace sync run identifier is invalid.");
        const runtime = await runtimeFor(claims, "user_send");
        let evidence: "recorded" | "skipped" | "failed" = "skipped";
        if (runtime.tenantRuntime && durability) {
          let saved: Awaited<ReturnType<typeof durability.saveNow>>;
          try { saved = await durability.saveNow(runtime.tenantRuntime); }
          catch (error) {
            const code = String((error as { code?: string }).code || "SOURCE_NOT_SAVED");
            throw new HttpError(503, code, "Workspace changes could not be saved; the workspace was retained.");
          }
          // The Backend completes a run only with build evidence. Collect it from the saved workspace now.
          // A failure here does not fail the save (the source is safe); the Backend then rejects the run
          // honestly because the evidence is missing.
          const appId = saved[0]?.appId;
          if (typeof body.runId === "string" && appId !== undefined) {
            try {
              const result = await durability.recordRunEvidence(runtime.tenantRuntime, appId, body.runId);
              evidence = result.recorded ? "recorded" : "skipped";
            } catch (error) {
              evidence = "failed";
              console.warn(JSON.stringify({ event: "run_evidence_failed", message: error instanceof Error ? error.message.slice(0, 160) : "unknown" }));
            }
          }
        }
        sendJson(response, 200, { ok: true, verified: true, evidence });
        return;
      }
      if (url.pathname === "/api/preview/probe" && request.method === "POST") {
        let body: { appId?: unknown };
        try {
          body = JSON.parse(
            (await readBody(request, 8 * 1024)).toString("utf8"),
          ) as { appId?: unknown };
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(
            400,
            "INVALID_PREVIEW_PROBE",
            "Preview probe requires a JSON body with an app ID.",
          );
        }
        if (
          typeof body.appId !== "number" ||
          !Number.isSafeInteger(body.appId) ||
          body.appId <= 0
        )
          throw new HttpError(
            400,
            "INVALID_PREVIEW_PROBE",
            "Preview probe requires a valid app ID.",
          );
        const runtime = await runtimeFor(claims);
        try {
          sendJson(
            response,
            200,
            runtime.tenantRuntime?.remote
              ? await probeRemotePreview(
                  runtime.tenantRuntime.remote,
                  body.appId,
                )
              : await probeRegisteredPreview(
                  runtime,
                  body.appId,
                  config.GATEWAY_PORT,
                ),
          );
        } catch (error) {
          if (error instanceof PreviewProbeError)
            throw new HttpError(error.status, error.code, error.message);
          throw error;
        }
        return;
      }
      if (url.pathname.startsWith("/api/publish/")) {
        if (!publishOrchestrator || !seltraBackend || !durability || !hasSeltraIdentity(claims))
          throw new HttpError(404, "NOT_FOUND", "Not found.");
        const publishClaims = { sub: claims.sub, coreWorkspaceKey: claims.coreWorkspaceKey, storeSlug: claims.storeSlug };
        const readJson = async (): Promise<Record<string, unknown>> => {
          try { return JSON.parse((await readBody(request, 8 * 1024)).toString("utf8")) as Record<string, unknown>; }
          catch { throw new HttpError(400, "INVALID_REQUEST", "A valid publish request is required."); }
        };
        const needAppId = (value: unknown): number => {
          if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new HttpError(400, "INVALID_REQUEST", "appId must be a positive integer.");
          return value;
        };
        const needKey = (value: unknown): string => {
          if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{8,200}$/.test(value)) throw new HttpError(400, "INVALID_REQUEST", "A valid idempotency key is required.");
          return value;
        };
        const publishError = (error: unknown): never => {
          if (error instanceof HttpError) throw error;
          if (error instanceof SeltraBackendError) throw new HttpError(error.status, error.code, error.message);
          if (error instanceof PublishFailure || error instanceof SiteBuildError) throw new HttpError(422, error.code, error.message);
          if (error instanceof VercelApiError) throw new HttpError(502, error.code, error.message);
          throw error;
        };
        try {
          if (url.pathname === "/api/publish/start" && request.method === "POST") {
            const body = await readJson();
            const appId = needAppId(body.appId);
            const runtime = await runtimeFor(claims, "user_approve");
            if (!runtime.tenantRuntime) throw new HttpError(503, "SELTRA_INTEGRATION_UNAVAILABLE", "Publishing needs a Seltra workspace.");
            const tenantRuntime = runtime.tenantRuntime;
            const source = {
              saveNow: async () => (await durability.saveNow(tenantRuntime)).map((item) => ({ appId: item.appId, sha: item.sha })),
              ...(cloudflareHosting ? { buildSite: cloudflareHosting.workspaceBuilder(tenantRuntime.workspaceKey, () => durability.appDir(tenantRuntime, appId)) } : {}),
            };
            sendJson(response, 202, await publishOrchestrator.start(publishClaims, appId, needKey(body.idempotencyKey), source, body.confirmReplaceLegacy === true));
            return;
          }
          if (url.pathname === "/api/publish/rollback" && request.method === "POST") {
            const body = await readJson();
            if (typeof body.deploymentId !== "string") throw new HttpError(400, "INVALID_REQUEST", "deploymentId is required.");
            sendJson(response, 202, await publishOrchestrator.rollback(publishClaims, needAppId(body.appId), body.deploymentId, needKey(body.idempotencyKey)));
            return;
          }
          if (url.pathname === "/api/publish/unpublish" && request.method === "POST") {
            const body = await readJson();
            await publishOrchestrator.unpublish(publishClaims, needAppId(body.appId), needKey(body.idempotencyKey));
            sendJson(response, 200, { publicationStatus: "UNPUBLISHED" });
            return;
          }
          if (url.pathname === "/api/publish/rename" && request.method === "POST") {
            const body = await readJson();
            if (typeof body.slug !== "string" || body.slug.length > 63) throw new HttpError(400, "INVALID_REQUEST", "slug is required.");
            sendJson(response, 200, await publishOrchestrator.rename(publishClaims, needAppId(body.appId), body.slug.trim().toLowerCase()));
            return;
          }
          if (url.pathname === "/api/publish/appearance" && request.method === "GET") {
            // What the published site will show in search results and link previews, read from its own index.html.
            const appId = Number(url.searchParams.get("appId"));
            if (!Number.isSafeInteger(appId) || appId < 1) throw new HttpError(400, "INVALID_REQUEST", "appId is required.");
            const runtime = await runtimeFor(claims, "preview_open");
            const html = runtime.tenantRuntime ? await durability.readAppFile(runtime.tenantRuntime, appId, "index.html") : undefined;
            sendJson(response, 200, { appearance: html ? parseAppearance(html) : null });
            return;
          }
          if (url.pathname === "/api/publish/status" && request.method === "GET") {
            const appId = url.searchParams.get("appId");
            if (!appId) throw new HttpError(400, "INVALID_REQUEST", "appId is required.");
            sendJson(response, 200, await seltraBackend.publishCall("status", { userId: claims.sub, appId, workspaceKey: claims.coreWorkspaceKey }));
            return;
          }
          if (url.pathname === "/api/publish/deployments" && request.method === "GET") {
            const appId = url.searchParams.get("appId");
            if (!appId) throw new HttpError(400, "INVALID_REQUEST", "appId is required.");
            const limit = Number(url.searchParams.get("limit") || 10);
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new HttpError(400, "INVALID_REQUEST", "limit must be between 1 and 50.");
            const cursor = url.searchParams.get("cursor");
            sendJson(response, 200, await seltraBackend.publishCall("history", { userId: claims.sub, appId, workspaceKey: claims.coreWorkspaceKey, limit, ...(cursor ? { cursor } : {}) }));
            return;
          }
          const events = url.pathname.match(/^\/api\/publish\/([^/]+)\/events$/);
          if (events && request.method === "GET") {
            const deploymentId = decodeURIComponent(events[1]);
            const header = Number(request.headers["last-event-id"] || 0);
            let cursor = Number.isSafeInteger(header) && header > 0 ? header : Math.max(0, Number(url.searchParams.get("sinceSeq") || 0)) || 0;
            response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
            response.flushHeaders?.();
            const send = (event: string, data: unknown, id?: number) => response.write(`${id ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
            let closed = false;
            let lastBeat = Date.now();
            response.once("close", () => { closed = true; });
            while (!closed && !response.writableEnded) {
              let snapshot: { status: string; events?: Array<{ seq: number; status: string; message?: string | null; createdAt?: string }> };
              try { snapshot = await seltraBackend.publishCall("deployment", { userId: claims.sub, deploymentId, sinceSeq: cursor }); }
              catch { send("error", { code: "BACKEND_REJECTED", message: "Deployment progress is temporarily unavailable." }); response.end(); return; }
              for (const item of snapshot.events || []) {
                if (item.seq <= cursor) continue;
                cursor = item.seq;
                send("stage", { seq: item.seq, status: item.status, message: item.message, ts: item.createdAt }, item.seq);
              }
              if (["LIVE", "FAILED", "SUPERSEDED", "DISABLED"].includes(snapshot.status)) {
                send("done", { outcome: snapshot.status, errorCode: snapshot.status === "FAILED" ? "PUBLISH_FAILED" : undefined }, cursor || undefined);
                response.end();
                return;
              }
              if (Date.now() - lastBeat >= 15_000) { response.write(": heartbeat\n\n"); lastBeat = Date.now(); }
              await new Promise((resolve) => setTimeout(resolve, 2_000));
            }
            return;
          }
        } catch (error) {
          publishError(error);
        }
        throw new HttpError(404, "NOT_FOUND", "Not found.");
      }
      if (url.pathname.startsWith("/api/brief/")) {
        // Project Brief: the Backend holds the versions; the copy goes to a sandbox only if one is already running.
        if (!seltraBackend || !hasSeltraIdentity(claims)) throw new HttpError(404, "NOT_FOUND", "Not found.");
        const backend = seltraBackend;
        const briefs = new BriefGateway(
          (route, payload) => backend.briefCall(route, payload),
          async (identity) => {
            const runtime = tenantRuntimes?.running(claims);
            if (!runtime || !durability) return undefined;
            const appDir = await durability.appDir(runtime, identity.coreAppId);
            if (!appDir) return undefined;
            return sandboxBriefCopy((argv, options) => durability.exec(runtime, argv, options), appDir, () => durability.scheduleSave(runtime));
          },
        );
        const readJson = async (): Promise<Record<string, unknown>> => {
          try { return JSON.parse((await readBody(request, 96 * 1024)).toString("utf8")) as Record<string, unknown>; }
          catch { throw new HttpError(400, "INVALID_REQUEST", "A valid plan request is required."); }
        };
        const positive = (value: unknown, name: string, min = 1): number => {
          const number = typeof value === "string" ? Number(value) : value;
          if (typeof number !== "number" || !Number.isSafeInteger(number) || number < min) throw new HttpError(400, "INVALID_REQUEST", `${name} must be a whole number.`);
          return number;
        };
        const identity = (appId: unknown) => ({ userId: claims.sub, workspaceKey: claims.coreWorkspaceKey, coreAppId: positive(appId, "appId") });
        try {
          if (url.pathname === "/api/brief/get" && request.method === "GET") {
            const version = url.searchParams.get("version");
            sendJson(response, 200, await briefs.get(identity(url.searchParams.get("appId")), version ? positive(version, "version") : undefined));
            return;
          }
          if (url.pathname === "/api/brief/patch" && request.method === "POST") {
            const body = await readJson();
            sendJson(response, 200, await briefs.patch(identity(body.appId), {
              baseVersion: positive(body.baseVersion, "baseVersion", 0),
              patch: body.patch,
              by: "merchant",
              ...(typeof body.originMode === "string" ? { originMode: body.originMode } : {}),
              ...(typeof body.originRequest === "string" ? { originRequest: body.originRequest } : {}),
            }));
            return;
          }
          if (url.pathname === "/api/brief/choose-direction" && request.method === "POST") {
            const body = await readJson();
            if (typeof body.directionId !== "string") throw new HttpError(400, "INVALID_REQUEST", "directionId is required.");
            sendJson(response, 200, await briefs.chooseDirection(identity(body.appId), { baseVersion: positive(body.baseVersion, "baseVersion"), directionId: body.directionId, by: "merchant" }));
            return;
          }
          if (url.pathname === "/api/brief/directions" && request.method === "POST") {
            // Plan design directions: one small model call through the gateway's own metered model path. No sandbox.
            const body = await readJson();
            const id = identity(body.appId);
            const baseVersion = positive(body.baseVersion, "baseVersion", 0);
            const action = body.action;
            if (action !== "propose" && action !== "refine" && action !== "another") throw new HttpError(400, "INVALID_REQUEST", "action must be propose, refine or another.");
            const { brief } = await backend.briefCall<{ brief: (Record<string, unknown> & { version: number; directions?: DesignDirection[]; selectedDirectionId?: string; origin?: { request?: string }; conversationFacts?: string[]; requirements?: Array<{ text: string }>; reuse?: string[] }) | null }>("get", id);
            const latestVersion = brief?.version ?? 0;
            // Checked before any model call, so a stale screen never spends credits.
            if (latestVersion !== baseVersion) throw new HttpError(409, "BRIEF_CONFLICT", "The plan was changed by someone else. Reload it and try again.", { latestVersion });
            const request = typeof body.request === "string" && body.request.trim() ? body.request.trim().slice(0, 4000) : brief?.origin?.request ?? "";
            if (!request) throw new HttpError(400, "INVALID_REQUEST", "Describe the store first.");
            const context = {
              request,
              storeName: claims.storeSlug,
              facts: [...(brief?.conversationFacts ?? []), ...(brief?.requirements ?? []).map((r) => r.text)].slice(0, 10),
              reuse: brief?.reuse ?? [],
            };
            const complete = loopbackComplete({
              baseUrl: `http://127.0.0.1:${config.GATEWAY_PORT}`,
              mint: () => internalModelCalls.mint(claims as SeltraSessionClaims),
              runId: `plan-directions-${randomUUID()}`,
            });
            const all = brief?.directions ?? [];
            const current = currentDirections(all);
            let patch: ReturnType<typeof directionsPatch>;
            let calls: number;
            try {
              if (action === "propose") {
                const result = await proposeDirections({ complete, context });
                patch = directionsPatch(all, { kind: "propose", directions: result.directions }, brief?.selectedDirectionId);
                calls = result.calls;
              } else {
                const target = current.find((d) => d.id === body.directionId);
                if (!target) throw new DirectionsError("DIRECTION_NOT_FOUND", "That direction is no longer on the plan. Reload and try again.");
                const other = current.find((d) => d.id !== target.id);
                if (action === "refine") {
                  if (typeof body.instruction !== "string" || !body.instruction.trim()) throw new HttpError(400, "INVALID_REQUEST", "Say what to change.");
                  const result = await refineDirection({ complete, context, target, ...(other ? { other } : {}), instruction: body.instruction });
                  patch = directionsPatch(all, { kind: "replace", replacedId: target.id, direction: result.direction }, brief?.selectedDirectionId);
                  calls = result.calls;
                } else {
                  if (!other) throw new DirectionsError("DIRECTION_NOT_FOUND", "Choose the direction to keep first.");
                  const result = await anotherDirection({ complete, context, keep: other, replace: target });
                  patch = directionsPatch(all, { kind: "replace", replacedId: target.id, direction: result.direction }, brief?.selectedDirectionId);
                  calls = result.calls;
                }
              }
            } catch (error) {
              if (error instanceof DirectionsError) {
                // The diagnosis describes the reply's shape only (lengths, missing fields), never its words.
                const diagnosis = error.detail?.join(" || ").slice(0, 600);
                if (diagnosis) console.info(JSON.stringify({ event: "brief_directions_unusable", action, code: error.code, diagnosis }));
                throw new HttpError(error.code === "DIRECTION_NOT_FOUND" ? 404 : 422, error.code, error.message, diagnosis ? { diagnosis } : {});
              }
              const failure = error as { status?: number; code?: string; message?: string };
              if (typeof failure.status === "number" && typeof failure.code === "string") throw new HttpError(failure.status, failure.code, failure.message ?? "The design model is unavailable right now.");
              throw error;
            }
            const saved = await briefs.patch(id, {
              baseVersion,
              patch,
              by: "seltra",
              ...(latestVersion === 0 ? { originMode: "plan", originRequest: request } : {}),
            });
            console.info(JSON.stringify({ event: "plan_directions", action, app: id.coreAppId, version: saved.brief.version, calls }));
            sendJson(response, 200, { ...saved, calls });
            return;
          }
          if (url.pathname === "/api/brief/approve" && request.method === "POST") {
            const body = await readJson();
            sendJson(response, 200, await briefs.approve(identity(body.appId), { version: positive(body.version, "version") }));
            return;
          }
        } catch (error) {
          if (error instanceof SeltraBackendError) throw new HttpError(error.status, error.code, error.message, error.details.latestVersion !== undefined ? { latestVersion: error.details.latestVersion } : {});
          throw error;
        }
        throw new HttpError(404, "NOT_FOUND", "Not found.");
      }
      if (url.pathname === "/api/queue/status" && request.method === "GET") {
        // Is this merchant's build waiting for a model? The dashboard says so instead of looking stuck.
        sendJson(response, 200, modelQueue.status(claims.workspaceId));
        return;
      }
      if (url.pathname === "/api/figma/import" && request.method === "POST") {
        // The merchant's own Figma sign-in comes first; Seltra's token (if set) only covers local and fallback use.
        const merchantToken = seltraBackend
          ? await seltraBackend.figmaAccessToken(claims.sub).catch(() => {
              throw new HttpError(503, "FIGMA_UNAVAILABLE", "Figma import is not available right now. Try again.");
            })
          : null;
        const credential: FigmaCredential | null = merchantToken
          ? { oauth: merchantToken }
          : config.FIGMA_ACCESS_TOKEN?.trim() || null;
        if (!credential)
          throw new HttpError(
            seltraBackend ? 409 : 503,
            seltraBackend ? "FIGMA_NOT_CONNECTED" : "FIGMA_NOT_CONFIGURED",
            seltraBackend ? "Connect Figma to import this design." : "Figma import is not configured on this Seltra gateway.",
          );
        let body: { url?: unknown };
        try {
          body = JSON.parse(
            (await readBody(request, 8 * 1024)).toString("utf8"),
          ) as { url?: unknown };
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(
            400,
            "INVALID_FIGMA_REQUEST",
            "Figma import requires a JSON body with a design URL.",
          );
        }
        if (typeof body.url !== "string" || body.url.length > 2_000)
          throw new HttpError(
            400,
            "INVALID_FIGMA_URL",
            "Figma import requires a valid design URL.",
          );
        try {
          parseFigmaFileUrl(body.url);
          const reference = await retrieveFigmaReference(body.url, credential);
          const previewImage = await downloadFigmaPreview(reference);
          sendJson(response, 200, { reference, ...(previewImage ? { previewImage } : {}) });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Figma import failed.";
          if (message === FIGMA_RECONNECT_MESSAGE && merchantToken && seltraBackend) {
            await seltraBackend.forgetFigma(claims.sub).catch(() => undefined);
            throw new HttpError(409, "FIGMA_NOT_CONNECTED", "Connect Figma again to import this design.");
          }
          const status =
            message === "Figma import is not configured."
              ? 503
              : message.startsWith("Only HTTPS") ||
                  message.startsWith("The Figma link") ||
                  message.startsWith("Paste a valid")
                ? 400
                : message.includes("could not be reached")
                  ? 502
                  : 422;
          throw new HttpError(status, "FIGMA_IMPORT_FAILED", message);
        }
        return;
      }
      const match = url.pathname.match(/^\/api\/rpc\/([^/]+)$/);
      if (match && request.method === "POST") {
        const channel = decodeURIComponent(match[1]);
        const requestStartedAt = Date.now();
        let logStatus = 500;
        response.once("finish", () =>
          console.log(
            JSON.stringify({
              time: new Date().toISOString(),
              userId: claims.sub,
              workspaceId: claims.workspaceId,
              traceId: request.headers["x-seltra-run-id"],
              channel,
              status: logStatus,
              durationMs: Date.now() - requestStartedAt,
            }),
          ),
        );
        if (!isWebChannelAllowed(channel))
          throw new HttpError(
            403,
            "CHANNEL_DISABLED",
            "This IPC channel is unavailable in the web runtime.",
          );
        logStatus = 403;
        const runtimeSessionId = request.headers["x-runtime-session"];
        const headerRunId = request.headers["x-seltra-run-id"];
        if (typeof headerRunId === "string" && /^[0-9a-f-]{36}$/i.test(headerRunId))
          latestRunIds.set(claims.workspaceId, headerRunId);
        const sessionOwner =
          typeof runtimeSessionId === "string"
            ? sessionOwners.get(runtimeSessionId)
            : undefined;
        if (
          typeof runtimeSessionId !== "string" ||
          !sessionOwner ||
          sessionOwner.userId !== claims.sub ||
          sessionOwner.workspaceId !== claims.workspaceId
        )
          throw new HttpError(
            403,
            "SESSION_FORBIDDEN",
            "Runtime session does not belong to this user.",
          );
        const body = await readBody(request, MAX_RPC_BODY_BYTES);
        // Preflight order: identity and entitlement (above), mode, attachment limits, then the atomic credit hold,
        // and only then does anything reach the sandbox. A metered prompt (Plan or Build) refused here never wakes
        // the sandbox's agent, calls a model or parses an attachment. Chat stays on its own free policy.
        const preflight = classifyDispatch(channel, body);
        const uploadRefusal = uploadQuota.take(claims.sub, measureAttachments(body));
        if (uploadRefusal) throw new HttpError(429, "UPLOAD_LIMIT", uploadRefusal);
        if (preflight.kind === "prompt" && preflight.metered && claims.authType === "seltra" && runBudgets) {
          const preflightStartedAt = Date.now();
          try {
            await runBudgets.hold({
              tenantId: claims.workspaceId,
              workspaceId: (claims as { creditWorkspaceId?: string }).creditWorkspaceId ?? claims.workspaceId,
              userId: claims.sub,
              // The key the model proxy uses for a runtime's calls, so its first call reuses this hold.
              runId: claims.workspaceId + "-" + utcDay(),
            });
            console.info(JSON.stringify({ event: "prompt_preflight", outcome: "accepted", mode: preflight.mode, attachments: preflight.attachments, durationMs: Date.now() - preflightStartedAt }));
          } catch (error) {
            const status =
              (error instanceof RunBudgetError || error instanceof SeltraBackendError) && error.status < 500
                ? error.status
                : 503;
            console.warn(JSON.stringify({ event: "prompt_preflight", outcome: "refused", mode: preflight.mode, status, durationMs: Date.now() - preflightStartedAt }));
            logStatus = status;
            throw new HttpError(
              status,
              status === 402 ? "CREDIT_LIMIT" : status === 409 ? "CREDITS_HELD" : "CREDIT_CHECK_UNAVAILABLE",
              status < 500 && error instanceof Error && error.message
                ? error.message
                : "Seltra could not check your credits just now, so nothing was started. Please send it again in a moment.",
            );
          }
        }
        const runtimeTarget = await runtimeFor(claims);
        const abort = new AbortController();
        request.once("aborted", () => abort.abort());
        response.once("close", () => {
          if (!response.writableEnded) abort.abort();
        });
        const callRuntime = (target: typeof runtimeTarget) => {
          const rpcUrl =
            target.baseUrl + "/rpc/" + encodeURIComponent(channel);
          return fetch(rpcUrl, {
            method: "POST",
            headers: {
              authorization: "Bearer " + target.rpcSecret,
              "content-type": "application/json",
              "x-runtime-session": runtimeSessionId,
              ...sandboxHeaders(target, "POST", rpcUrl),
            },
            body: new Uint8Array(body),
            signal: abort.signal,
          });
        };
        const rpcStartedAt = Date.now();
        let upstream = await callRuntime(runtimeTarget).catch((error) => {
          console.warn(
            JSON.stringify({
              event: "runtime_rpc_failed",
              channel,
              remote: Boolean(runtimeTarget.tenantRuntime?.remote),
              durationMs: Date.now() - rpcStartedAt,
              message: String((error as Error)?.message ?? error).slice(0, 200),
            }),
          );
          throw error;
        });
        if (runtimeTarget.tenantRuntime?.remote)
          console.info(
            JSON.stringify({
              event: "runtime_rpc",
              channel,
              status: upstream.status,
              durationMs: Date.now() - rpcStartedAt,
            }),
          );
        if (upstream.status === 503 && runtimeTarget.tenantRuntime?.remote) {
          // The sandbox went to sleep (or is still waking). Allocation is idempotent on the Worker,
          // so ask again once; the retry reaches the same workspace, never a second one.
          const waking = (await upstream.clone().json().catch(() => null)) as {
            code?: unknown;
          } | null;
          if (waking?.code === "RUNTIME_WAKING") {
            tenantRuntimes?.revive(runtimeTarget.tenantRuntime);
            const revived = await runtimeFor(claims, "user_send");
            upstream = await callRuntime(revived);
          }
        }
        let result: unknown;
        try {
          result = JSON.parse(await upstream.text());
        } catch {
          result = {
            ok: false,
            error: {
              code: "RUNTIME_INVALID_RESPONSE",
              message: "Runtime returned an invalid response.",
            },
          };
        }
        const rewritten = await rewriteWithPreviewTokens(result, claims);
        logStatus = upstream.status;
        sendJson(response, upstream.status, rewritten);
        return;
      }
      if (url.pathname === "/api/auth/me")
        throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
      throw new HttpError(404, "NOT_FOUND", "Not found.");
    }
    if (url.pathname === "/login") {
      response.writeHead(302, { location: "/" });
      response.end();
      return;
    }
    const claims = await authenticate(request);
    if (!claims) {
      if (request.method === "GET" || request.method === "HEAD") {
        response.writeHead(302, { location: "/login" });
        response.end();
        return;
      }
      throw new HttpError(401, "UNAUTHORIZED", "Authentication is required.");
    }
    const requested = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const candidate = path.resolve(distRoot, requested || "index.html");
    const relative = path.relative(distRoot, candidate);
    if (relative.startsWith("..") || path.isAbsolute(relative))
      throw new HttpError(404, "NOT_FOUND", "Not found.");
    let filePath = candidate;
    let stat = await fs.stat(filePath).catch(() => null);
    if (!stat?.isFile()) {
      filePath = path.join(distRoot, "index.html");
      stat = await fs.stat(filePath).catch(() => null);
    }
    if (!stat?.isFile())
      throw new HttpError(
        503,
        "WEB_BUILD_MISSING",
        "Web renderer is not built. Run npm run build:web.",
      );
    let body = await fs.readFile(filePath);
    if (path.basename(filePath) === "index.html") {
      const configuration =
        '<script>window.__SELTRA_CONFIG__={rpcPathPrefix:"/api"};</script>';
      let html = body.toString("utf8");
      const moduleScript = html.search(/<script[^>]+type=["']module["']/i);
      html =
        moduleScript >= 0
          ? html.slice(0, moduleScript) +
            configuration +
            html.slice(moduleScript)
          : html.replace("</head>", configuration + "</head>");
      body = Buffer.from(html);
      response.setHeader("cache-control", "no-cache");
    } else if (/\.[a-f0-9]{8,}\./i.test(path.basename(filePath))) {
      response.setHeader(
        "cache-control",
        "public, max-age=31536000, immutable",
      );
    }
    response.writeHead(200, {
      "content-type": mimeType(filePath),
      "content-length": body.length,
    });
    response.end(request.method === "HEAD" ? undefined : body);
  }

  server.on("upgrade", (request, socket, head) => {
    const upgradeStartedAt = Date.now();
    if ((request.url ?? "").startsWith("/api/events")) {
      console.info(JSON.stringify({ event: "websocket_upgrade_start", path: "/api/events", host: request.headers.host, origin: request.headers.origin }));
      socket.once("close", () =>
        console.info(JSON.stringify({ event: "websocket_upgrade_socket_closed", path: "/api/events", afterMs: Date.now() - upgradeStartedAt })),
      );
    }
    void (async () => {
      try {
        const url = new URL(request.url ?? "/", "http://gateway.invalid");
        if (!primaryHost(request, config)) {
          const host = (request.headers.host ?? "").split(":")[0].toLowerCase();
          const suffix = "." + config.PREVIEW_BASE_DOMAIN.toLowerCase();
          if (!host.endsWith(suffix))
            throw new HttpError(404, "NOT_FOUND", "Not found.");
          const label = host.slice(0, -suffix.length);
          const previewOrigin = request.headers.origin;
          if (previewOrigin) {
            const publicPort =
              config.previewPort === undefined ? "" : ":" + config.previewPort;
            const expectedOrigin =
              config.previewScheme +
              "://" +
              label +
              "." +
              config.PREVIEW_BASE_DOMAIN +
              publicPort;
            if (previewOrigin !== expectedOrigin)
              throw new HttpError(
                403,
                "PREVIEW_ORIGIN_FORBIDDEN",
                "Preview origin is not allowed.",
              );
          }
          let previewSession = localClaims;
          // Tenant previews (`ws-<key>-app-<id>`) always need their signed token or session cookie, in dev too:
          // without it the socket got local claims and the tenant label was answered PREVIEW_NOT_FOUND, so
          // the preview never received hot-reload updates.
          if (
            (config.NODE_ENV === "production" &&
              config.GATEWAY_HOST !== "127.0.0.1" &&
              config.GATEWAY_HOST !== "localhost") ||
            /^ws-[a-f0-9]{12}-app-/.test(label)
          ) {
            const queryToken =
              url.searchParams.get("preview_token") ?? undefined;
            const queryClaims = await validPreviewToken(queryToken, label, [
              "preview",
            ]);
            const cookieToken = cookies(request).get("seltra_preview");
            const cookieClaims = queryClaims
              ? null
              : await validPreviewToken(cookieToken, label, [
                  "preview",
                  "preview_session",
                ]);
            const previewClaims = queryClaims ?? cookieClaims;
            if (!previewClaims)
              throw new HttpError(
                401,
                "PREVIEW_TOKEN_REQUIRED",
                "Preview token required.",
              );
            const identity = await previewIdentity(previewClaims);
            if (!identity)
              throw new HttpError(
                401,
                "PREVIEW_TOKEN_REQUIRED",
                "Preview token is invalid or expired.",
              );
            previewSession = identity;
            if (url.searchParams.has("preview_token")) {
              url.searchParams.delete("preview_token");
              request.url = url.pathname + url.search;
            }
          }
          const upstream = await resolvePreviewPort(label, previewSession);
          if (upstream.kind === "remote") {
            request.url =
              upstream.pathPrefix +
              ((request.url ?? "/").startsWith("/") ? request.url : "/" + request.url);
            previewProxy.ws(request, socket, head, {
              target: upstream.origin,
              changeOrigin: true,
              secure: true,
              headers: upstream.sign("GET", upstream.origin + request.url),
            });
            return;
          }
          const internalPreviewOrigin = "http://" + upstream.host;
          previewProxy.ws(request, socket, head, {
            target: "http://127.0.0.1:" + upstream.port,
            headers: {
              host,
              origin: internalPreviewOrigin,
            },
          });
          return;
        }
        if (url.pathname !== "/api/events")
          throw new HttpError(404, "NOT_FOUND", "Not found.");
        checkOrigin(request);
        const ticket = url.searchParams.get("ticket");
        let claims: SessionClaims | null;
        if (ticket) {
          if (ticket.length > 4096 || !seltraBackend)
            throw new HttpError(
              401,
              "WS_TICKET_INVALID",
              "Websocket ticket is invalid or expired.",
            );
          try {
            const redeemed = await seltraBackend.redeemWsTicket(ticket);
            claims = { ...redeemed.claims, authType: "seltra" };
          } catch (error) {
            if (error instanceof SeltraBackendError)
              throw new HttpError(
                error.status >= 500 ? 503 : error.status,
                error.code,
                error.message,
              );
            throw error;
          }
          url.searchParams.delete("ticket");
          request.url = url.pathname + url.search;
        } else {
          claims = await authenticate(request);
        }
        if (!claims)
          throw new HttpError(
            401,
            "UNAUTHORIZED",
            "Authentication is required.",
          );
        const runtimeTarget = await runtimeFor(claims);
        console.info(JSON.stringify({ event: "websocket_runtime_ready", remote: Boolean(runtimeTarget.tenantRuntime?.remote), elapsedMs: Date.now() - upgradeStartedAt, socketDestroyed: socket.destroyed }));
        const tenantRuntime = runtimeTarget.tenantRuntime;
        if (tenantRuntime) tenantRuntimes?.retain(tenantRuntime);
        const runId = url.searchParams.get("runId");
        const traceId =
          runId && /^[a-f0-9-]{36}$/i.test(runId) ? runId : undefined;
        console.info(
          JSON.stringify({
            event: "core_project_phase",
            projectId: claims.workspaceId,
            ...(traceId ? { traceId } : {}),
            phase: "websocket identity verified",
            at: new Date().toISOString(),
          }),
        );
        wss.handleUpgrade(request, socket, head, (browser) => {
          const eventsUrl = new URL(runtimeTarget.baseUrl + "/events");
          const resumeKey = claims.sub + ":" + claims.workspaceId;
          const resumable = tenantRuntime?.remote
            ? resumableSessions.get(resumeKey)
            : undefined;
          let lastForwardedSeq = 0;
          if (resumable && resumable.expiresAt > Date.now()) {
            lastForwardedSeq = resumable.lastSeq;
            eventsUrl.searchParams.set("resume", resumable.runtimeSessionId);
            eventsUrl.searchParams.set("after", String(resumable.lastSeq));
            console.info(
              JSON.stringify({
                event: "websocket_resume_requested",
                after: resumable.lastSeq,
              }),
            );
          }
          // Sign while the URL is still http(s): the Worker verifies method + path + query.
          const eventsSignature = sandboxHeaders(
            runtimeTarget,
            "GET",
            eventsUrl.toString(),
          );
          eventsUrl.protocol = eventsUrl.protocol === "https:" ? "wss:" : "ws:";
          const runtime = new WebSocket(eventsUrl, {
            headers: {
              authorization: "Bearer " + runtimeTarget.rpcSecret,
              ...eventsSignature,
            },
          });
          const pair: EventSession = {
            userId: claims.sub,
            workspaceId: claims.workspaceId,
            browser,
            runtime,
            tenantRuntime,
            isBusy: () => turnActive || detached,
            // Idle or reclaimed: the page parks and comes back later. Removed: a normal close, so the page's reconnect
            // meets the Backend's refusal and stops.
            closeIdle: (reason) =>
              reason === "destroyed" || reason === "revoked"
                ? closeBoth("gateway", 1008, "Workspace removed")
                : closeBoth("gateway", WORKSPACE_IDLE_CLOSE_CODE, "Workspace idle"),
          };
          eventSessions.add(pair);
          const openedAt = Date.now();
          let runtimeSessionId: string | undefined;
          let closed = false;
          let queuedRuntimeBytes = 0;
          // Bytes sent toward the browser per channel (a machine snapshot per machine id), so a backpressure close
          // says what filled the buffer. Names and byte counts only, never frame contents.
          const channelBytes = new Map<string, number>();
          let runtimeMessageQueue = Promise.resolve();
          // A build turn is running in the sandbox (started, not yet ended or failed).
          let turnActive = false;
          // The browser left during a running turn: the gateway keeps listening to the runtime (forwarding nothing) so the
          // turn's end still saves the app to GitHub/R2 and closes the run. Before this, a merchant who reloaded or closed
          // the tab mid-build left the work unsaved and the run "running" until the 15-minute reaper.
          let detached = false;
          let detachedTimer: NodeJS.Timeout | undefined;
          let released = false;
          const releaseOnce = () => {
            if (released) return;
            released = true;
            if (detachedTimer) clearTimeout(detachedTimer);
            detachedTimer = undefined;
            eventSessions.delete(pair);
            if (pair.tenantRuntime)
              tenantRuntimes?.release(pair.tenantRuntime);
          };
          const closeBoth = (
            who: "browser" | "runtime" | "gateway",
            code = 1001,
            reason = "Connection closed",
          ) => {
            console.info(
              JSON.stringify({
                event: "websocket_close",
                endpoint: "/api/events",
                who,
                code,
                reason: reason.slice(0, 120),
                sessionAgeMs: Date.now() - openedAt,
                browserBufferedBytes: browser.bufferedAmount,
                runtimeBufferedBytes: runtime.bufferedAmount,
                queuedRuntimeBytes,
                ...(code === 1009
                  ? {
                      topChannels: [...channelBytes.entries()]
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 6)
                        .map(([channel, bytes]) => `${channel}=${bytes}`),
                    }
                  : {}),
                ...(detached ? { detached: true, turnActive } : {}),
              }),
            );
            if (closed) {
              // The detached watch ends: the turn finished, the runtime closed (or a resumed browser took the session
              // over), or the resume window ran out.
              if (detached && who !== "browser") {
                detached = false;
                // No end frame was seen: save whatever the agent wrote so far rather than nothing.
                if (turnActive && tenantRuntime?.remote && durability)
                  durability.scheduleSave(tenantRuntime);
                if (runtime.readyState < WebSocket.CLOSING)
                  runtime.close(1000, reason.slice(0, 120));
                releaseOnce();
              }
              return;
            }
            closed = true;
            const keepWatching =
              who === "browser" &&
              turnActive &&
              Boolean(tenantRuntime?.remote) &&
              Boolean(durability) &&
              runtime.readyState === WebSocket.OPEN;
            const forwardedCode =
              code === 1005 || code === 1006 || code === 1015 ? 1011 : code;
            if (browser.readyState < WebSocket.CLOSING)
              browser.close(forwardedCode, reason.slice(0, 120));
            if (!keepWatching && runtime.readyState < WebSocket.CLOSING)
              runtime.close(forwardedCode, reason.slice(0, 120));
            if (runtimeSessionId) {
              if (tenantRuntime?.remote) {
                // Keep the RPC session valid and resumable for the window; the runtime decides
                // whether there is anything worth keeping (a running chat).
                const keptId = runtimeSessionId;
                const previous = resumableSessions.get(resumeKey);
                if (previous) {
                  clearTimeout(previous.timer);
                  if (previous.runtimeSessionId !== keptId)
                    sessionOwners.delete(previous.runtimeSessionId);
                }
                const timer = setTimeout(() => {
                  if (resumableSessions.get(resumeKey)?.runtimeSessionId === keptId)
                    resumableSessions.delete(resumeKey);
                  sessionOwners.delete(keptId);
                }, RESUME_WINDOW_MS);
                timer.unref?.();
                resumableSessions.set(resumeKey, {
                  runtimeSessionId: keptId,
                  lastSeq: lastForwardedSeq,
                  expiresAt: Date.now() + RESUME_WINDOW_MS,
                  timer,
                });
              } else {
                sessionOwners.delete(runtimeSessionId);
              }
            }
            if (keepWatching) {
              detached = true;
              detachedTimer = setTimeout(
                () => closeBoth("gateway", 1000, "Detached turn watch expired"),
                RESUME_WINDOW_MS,
              );
              detachedTimer.unref?.();
              console.info(
                JSON.stringify({
                  event: "websocket_turn_watch_detached",
                  workspace: tenantRuntime?.workspaceKey,
                  windowMs: RESUME_WINDOW_MS,
                }),
              );
              return;
            }
            releaseOnce();
          };
          runtime.on("message", (data, isBinary) => {
            const size = isBinary
              ? Buffer.isBuffer(data)
                ? data.byteLength
                : Buffer.byteLength(data.toString())
              : Buffer.byteLength(data.toString());
            queuedRuntimeBytes += size;
            if (
              runtime.bufferedAmount > config.GATEWAY_WS_BUFFER_LIMIT ||
              browser.bufferedAmount > config.GATEWAY_WS_BUFFER_LIMIT ||
              queuedRuntimeBytes > config.GATEWAY_WS_BUFFER_LIMIT
            ) {
              closeBoth("gateway", 1009, "Backpressure limit exceeded");
              return;
            }
            runtimeMessageQueue = runtimeMessageQueue
              .then(async () => {
                try {
                  const forward = !closed && browser.readyState === WebSocket.OPEN;
                  if (!forward && !detached) return;
                  let outgoing: Buffer | string = isBinary
                    ? Buffer.isBuffer(data)
                      ? data
                      : Array.isArray(data)
                        ? Buffer.concat(data)
                        : Buffer.from(data)
                    : data.toString();
                  let frameSeq: number | undefined;
                  if (!isBinary) {
                    try {
                      const frame = JSON.parse(data.toString()) as {
                        channel?: string;
                        payload?: { id?: unknown };
                        seq?: unknown;
                      };
                      if (typeof frame.seq === "number") frameSeq = frame.seq;
                      const machineId = (frame.payload as { machineId?: unknown } | undefined)?.machineId;
                      const channelLabel =
                        frame.channel === "distributed-machine:snapshot" && typeof machineId === "string"
                          ? `snapshot:${machineId.slice(0, 40)}`
                          : String(frame.channel ?? "unknown").slice(0, 60);
                      if (channelBytes.size < 200 || channelBytes.has(channelLabel))
                        channelBytes.set(channelLabel, (channelBytes.get(channelLabel) ?? 0) + size);
                      if (
                        frame.channel === "chat:stream:start" ||
                        frame.channel === "chat:response:ack" ||
                        frame.channel === "chat:response:chunk"
                      )
                        turnActive = true;
                      const turnFinished =
                        frame.channel === "chat:response:end" || frame.channel === "chat:response:error";
                      if (turnFinished) turnActive = false;
                      // A build turn finished, or stopped on an error: save the app once (debounced, never blocks the
                      // frame), so whatever the agent wrote is in GitHub before the sandbox can idle out or be replaced.
                      if (
                        (frame.channel === "chat:response:end" || frame.channel === "chat:response:error") &&
                        tenantRuntime?.remote &&
                        durability
                      )
                        durability.scheduleSave(tenantRuntime);
                      if (frame.channel === "chat:response:end") {
                        runBudgets?.turnEnded(claims.workspaceId);
                        const endedRunId = latestRunIds.get(claims.workspaceId);
                        if (endedRunId && seltraBackend)
                          void seltraBackend
                            .recordRunEvent(endedRunId, {
                              type: "run.worker.completed",
                              phase: "verify",
                              payload: { outcome: "turn_ended", source: "gateway" },
                              eventKey: `gateway-turn-ended:${endedRunId}:${frameSeq ?? Date.now()}`,
                            })
                            .catch((error: unknown) => console.warn(JSON.stringify({ event: "run_turn_end_record_failed", message: error instanceof Error ? error.message.slice(0, 120) : "unknown" })));
                      }
                      if (
                        frame.channel === "web:session" &&
                        typeof frame.payload?.id === "string"
                      ) {
                        runtimeSessionId = frame.payload.id;
                        sessionOwners.set(runtimeSessionId, {
                          userId: claims.sub,
                          workspaceId: claims.workspaceId,
                        });
                      }
                      if (!forward) {
                        // Detached: the save and the run record above are all this frame was needed for.
                        if (turnFinished) {
                          console.info(JSON.stringify({ event: "detached_turn_finished", workspace: tenantRuntime?.workspaceKey, channel: frame.channel }));
                          closeBoth("gateway", 1000, "Turn finished while detached");
                        }
                        return;
                      }
                      outgoing = JSON.stringify(
                        await rewriteWithPreviewTokens(frame, claims),
                      );
                    } catch {
                      /* forward opaque engine events unchanged */
                    }
                  }
                  if (forward && browser.readyState === WebSocket.OPEN) {
                    browser.send(outgoing, { binary: isBinary });
                    if (frameSeq !== undefined)
                      lastForwardedSeq = Math.max(lastForwardedSeq, frameSeq);
                  }
                } finally {
                  queuedRuntimeBytes = Math.max(0, queuedRuntimeBytes - size);
                }
              })
              .catch(() => {
                closeBoth("gateway", 1011, "WebSocket forwarding failed");
              });
          });
          browser.on("message", (data, isBinary) => {
            if (
              browser.bufferedAmount > config.GATEWAY_WS_BUFFER_LIMIT ||
              runtime.bufferedAmount > config.GATEWAY_WS_BUFFER_LIMIT
            ) {
              closeBoth("gateway", 1009, "Backpressure limit exceeded");
              return;
            }
            // The page's keep-alive ping is not the merchant doing anything; every other message is.
            if (tenantRuntime && (isBinary || !data.toString().includes('"client:ping"')))
              tenantRuntimes?.touch(tenantRuntime);
            if (runtime.readyState === WebSocket.OPEN)
              runtime.send(data, { binary: isBinary });
          });
          browser.once("close", (code, reason) =>
            closeBoth("browser", code, reason.toString()),
          );
          runtime.once("close", (code, reason) =>
            closeBoth("runtime", code, reason.toString()),
          );
          browser.once("error", () =>
            closeBoth("browser", 1011, "Browser connection failed"),
          );
          runtime.once("error", (error) => {
            console.warn(
              JSON.stringify({
                event: "runtime_websocket_error",
                remote: Boolean(tenantRuntime?.remote),
                message: String((error as Error)?.message ?? error).slice(0, 200),
              }),
            );
            closeBoth("runtime", 1011, "Runtime connection failed");
          });
          runtime.once("unexpected-response", (_request, upstream) => {
            console.warn(
              JSON.stringify({
                event: "runtime_websocket_rejected",
                remote: Boolean(tenantRuntime?.remote),
                status: upstream.statusCode,
              }),
            );
            // A sandbox that answers 401 to a correctly signed gateway request was started with secrets this
            // gateway no longer holds (a different gateway process, or a rotated service secret). It cannot
            // be reattached, so retire it: the browser's next attempt allocates a fresh one with the current
            // secrets and the durable restore fills it from GitHub/R2. Never loops: a new sandbox starts
            // with the secrets this gateway derives.
            // 503 means the runtime is not answering (the container exited or is still waking). Forget the cached
            // handle so the browser's next attempt asks the Worker to (re)start it; allocation is idempotent. Without
            // this the gateway kept retrying a dead container forever and the preview never opened.
            if (upstream.statusCode === 503 && tenantRuntime?.remote) {
              tenantRuntimes?.revive(tenantRuntime);
              console.warn(JSON.stringify({ event: "runtime_handle_dropped", workspace: tenantRuntime.workspaceKey, status: 503 }));
            }
            if (upstream.statusCode === 401 && tenantRuntime?.remote) {
              const stale = tenantRuntime;
              tenantRuntimes?.revive(stale);
              void executionProvider
                .destroyWorkspace?.(stale.workspaceKey, { caller: "stale_sandbox_secrets", reason: "destroy" })
                .then(
                  () => console.warn(JSON.stringify({ event: "stale_sandbox_retired", workspace: stale.workspaceKey })),
                  (error: unknown) => console.warn(JSON.stringify({ event: "stale_sandbox_retire_failed", workspace: stale.workspaceKey, message: error instanceof Error ? error.message.slice(0, 160) : "unknown" })),
                );
            }
            // With this listener attached, ws no longer emits "error" for a non-101 answer,
            // so close both sides here or the browser socket would hang open.
            _request.destroy();
            closeBoth("runtime", 1011, "Runtime rejected connection");
          });
          runtime.once("open", () =>
            console.info(
              JSON.stringify({
                event: "runtime_websocket_open",
                remote: Boolean(tenantRuntime?.remote),
                afterMs: Date.now() - openedAt,
              }),
            ),
          );
        });
      } catch (error) {
        const status = error instanceof HttpError ? error.status : 500;
        console.warn(
          JSON.stringify({
            event: "websocket_upgrade_failed",
            path: (request.url ?? "").split("?")[0].slice(0, 120),
            status,
            code: error instanceof HttpError ? error.code : undefined,
            message: String((error as Error)?.message ?? error).slice(0, 200),
            elapsedMs: Date.now() - upgradeStartedAt,
            socketDestroyed: socket.destroyed,
          }),
        );
        socket.write(
          "HTTP/1.1 " +
            status +
            " " +
            (status === 401
              ? "Unauthorized"
              : status === 403
                ? "Forbidden"
                : status === 429
                  ? "Too Many Requests"
                  : status >= 500
                    ? "Service Unavailable"
                    : "Not Found") +
            "\r\nConnection: close\r\n\r\n",
        );
        socket.destroy();
      }
    })();
  });

  function onShutdown(): void {
    for (const pair of eventSessions) {
      pair.browser.close(1001, "Gateway shutting down");
      pair.runtime.close(1001, "Gateway shutting down");
    }
    previewProxy.close();
    void runBudgets?.flushAll().catch(() => undefined);
    void tenantRuntimes?.closeAll().catch((error) => {
      console.error("Could not stop tenant runtimes cleanly.", error);
      process.exitCode = 1;
    });
    void prismaClient?.$disconnect();
    void nest.close();
  }
  process.once("SIGINT", onShutdown);
  process.once("SIGTERM", onShutdown);
  const address = server.address();
  console.log(
    JSON.stringify({
      event: "gateway_listening",
      host: config.GATEWAY_HOST,
      port:
        typeof address === "object" && address
          ? address.port
          : config.GATEWAY_PORT,
    }),
  );
}

void main();
