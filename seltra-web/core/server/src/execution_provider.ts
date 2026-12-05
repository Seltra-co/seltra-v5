import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * Workspace execution boundary (Step 3A).
 *
 * `host`        - the original behaviour: the tenant runtime is a child process on the gateway's disk.
 *                 `TenantRuntimeSupervisor` keeps that code path unchanged.
 * `cloudflare`  - the tenant runtime runs in a Cloudflare Sandbox (container) behind the signed sandbox
 *                 gateway Worker (`edge/sandbox-gateway`). The sandbox is the source of truth for the
 *                 workspace files while it lives; nothing on the gateway's disk is read for the app.
 *
 * Agent tools never see this layer: they talk to the runtime's own RPC, which is identical in both modes.
 */
export type ExecutionMode = "host" | "cloudflare";

export type ExecutionIntent =
  | "user_send"
  | "user_approve"
  | "preview_open"
  | "restore"
  | "e2e";

export type StartRemoteRequest = {
  /** 12 to 128 hex characters; the stable workspace identity. */
  workspaceKey: string;
  /** Seltra project (workspace) id; bound into the signed create request. */
  projectId: string;
  intent: ExecutionIntent;
  /** Full runtime environment as prepared by the supervisor (filtered here). */
  runtimeEnv: Record<string, string | undefined>;
  caller?: string;
  traceId?: string;
};

export type RemoteRuntimeConnection = {
  /** `<gateway>/v1/workspaces/<key>/runtime`; append `/rpc/<channel>`, `/events`, `/internal/...`. */
  baseUrl: string;
  /** Signed-gateway headers for a request to `url` (an absolute URL on the gateway). */
  signUrl(method: string, url: string): Record<string, string>;
  /** `<gateway>/v1/workspaces/<key>/preview/<appId>` for the HTTP/WebSocket preview proxy. */
  previewBaseUrl(appId: number): string;
  sandboxId: string;
  createDurationMs: number;
};

export type SandboxCallStat = {
  count: number;
  failures: number;
  medianMs: number;
  maxMs: number;
  totalMs: number;
};

export interface WorkspaceExecutionProvider {
  readonly mode: ExecutionMode;
  assertReady(): Promise<void>;
  startRemote?(request: StartRemoteRequest): Promise<RemoteRuntimeConnection>;
  destroyWorkspace?(
    workspaceKey: string,
    context?: { caller?: string; traceId?: string; reason?: DestroyReason },
  ): Promise<void>;
  listWorkspaces?(): Promise<
    Array<{ workspaceKey: string; createdAt: number; lastSeenAt: number }>
  >;
}

export type DestroyReason = "delete" | "idle" | "destroy";

const WORKSPACE_KEY = /^[a-f0-9]{12,128}$/i;
const PROJECT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const INTENTS = new Set<ExecutionIntent>([
  "user_send",
  "user_approve",
  "preview_open",
  "restore",
  "e2e",
]);

/**
 * Environment names the sandbox runtime may receive. Must stay identical to `ALLOWED_RUNTIME_ENV`
 * in `edge/sandbox-gateway/src/index.js` (a test compares the two so they cannot drift). Secrets that
 * only the gateway needs (provider API keys, DB URLs, signing secrets) are deliberately absent.
 */
export const SANDBOX_RUNTIME_ENV_NAMES: readonly string[] = [
  "NODE_ENV",
  "CI",
  "DYAD_WEB_RUNTIME",
  "DYAD_WEB_RUNTIME_ENTRY",
  "DYAD_WORKSPACE_ID",
  "DYAD_USER_DATA",
  "DYAD_APPS_DIR",
  "DYAD_TMP_DIR",
  "RUNTIME_RPC_HOST",
  "RUNTIME_RPC_PORT",
  "RUNTIME_RPC_SECRET",
  "RUNTIME_SECRETS_KEY",
  "WORKSPACE_MODEL_TOKEN",
  "SELTRA_ENGINE_API_KEY",
  "SELTRA_ENGINE_CREDIT_IDENTITY",
  "SELTRA_ENGINE_URL",
  "MODEL_GATEWAY_URL",
  "PREVIEW_BASE_DOMAIN",
  "PREVIEW_PUBLIC_SCHEME",
  "PREVIEW_PUBLIC_PORT",
  "WEB_RUNTIME_FRAME_ANCESTORS",
  "AI_PROVIDER",
  "AI_MODEL_DEFAULT",
  "AI_MODEL_FALLBACKS",
  "AI_MODEL_TOOL_FALLBACKS",
  "AI_MODEL_REASONING",
  "AI_MODEL_FAST",
  "AI_MODEL_VISION",
  "AI_MODEL_IMAGE",
  "AI_MODEL_CHAT",
  "SELTRA_MAX_PROMPT_ATTACHMENTS",
  "SELTRA_ORCHESTRATION_ENABLED",
  "SELTRA_DESIGN_INTELLIGENCE_ENABLED",
  "SELTRA_BROWSER_QA_ENABLED",
  "SELTRA_MULTIMODAL_INPUT_ENABLED",
  "SELTRA_GATEWAY_SELF_TEST",
];

export const SANDBOX_RUNTIME_PORT = 8787;

export function sandboxRuntimeEnvironment(
  env: Record<string, string | undefined>,
): Record<string, string> {
  const allowed = new Set(SANDBOX_RUNTIME_ENV_NAMES);
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (allowed.has(name) && typeof value === "string" && value !== "")
      result[name] = value;
  }
  // The runtime lives under /workspace inside the container and listens on all interfaces so the
  // Worker can reach it; the gateway never sees these paths.
  result.DYAD_USER_DATA = "/workspace/userData";
  result.DYAD_APPS_DIR = "/workspace/apps";
  result.DYAD_TMP_DIR = "/workspace/tmp";
  result.RUNTIME_RPC_HOST = "0.0.0.0";
  result.RUNTIME_RPC_PORT = String(SANDBOX_RUNTIME_PORT);
  return result;
}

export class SandboxGatewayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type SandboxProviderOptions = {
  gatewayUrl: string;
  signingSecret: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

/** Correlation-friendly route label: the workspace key never appears in logs or stats keys. */
function routeLabel(route: string): string {
  return route
    .split("?")[0]
    .replace(/\/v1\/workspaces\/[a-f0-9]{12,128}/i, "/v1/workspaces/:key");
}

export class CloudflareSandboxProvider implements WorkspaceExecutionProvider {
  readonly mode = "cloudflare" as const;
  private readonly gatewayUrl: string;
  private readonly signingSecret: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly samples = new Map<string, { durations: number[]; failures: number }>();

  constructor(options: SandboxProviderOptions) {
    this.gatewayUrl = options.gatewayUrl.trim().replace(/\/+$/, "");
    this.signingSecret = options.signingSecret.trim();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  static fromEnv(env: NodeJS.ProcessEnv): CloudflareSandboxProvider {
    return new CloudflareSandboxProvider({
      gatewayUrl: env.SANDBOX_GATEWAY_URL ?? "",
      signingSecret: env.SANDBOX_GATEWAY_SIGNING_SECRET ?? "",
    });
  }

  async assertReady(): Promise<void> {
    if (!this.gatewayUrl)
      throw new Error("Cloudflare execution requires SANDBOX_GATEWAY_URL.");
    if (!/^https:\/\//.test(this.gatewayUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(this.gatewayUrl))
      throw new Error("SANDBOX_GATEWAY_URL must be https (or localhost for a local Worker).");
    if (this.signingSecret.length < 32)
      throw new Error(
        "Cloudflare execution requires SANDBOX_GATEWAY_SIGNING_SECRET (at least 32 characters).",
      );
    let health: Response;
    try {
      health = await this.fetchImpl(`${this.gatewayUrl}/healthz`, {
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      throw new Error("Cloudflare sandbox gateway is unreachable.");
    }
    if (!health.ok)
      throw new Error(
        `Cloudflare sandbox gateway health check failed (${health.status}).`,
      );
  }

  /** Signed-gateway headers. The Worker verifies method + path + query + timestamp + one-time nonce. */
  signRequest(method: string, pathAndQuery: string): Record<string, string> {
    const timestamp = String(this.now());
    const nonce = randomBytes(24).toString("base64url");
    const message = [method.toUpperCase(), pathAndQuery, timestamp, nonce].join("\n");
    const signature = createHmac("sha256", this.signingSecret)
      .update(message)
      .digest("hex");
    return {
      "x-sandbox-timestamp": timestamp,
      "x-sandbox-nonce": nonce,
      "x-sandbox-signature": signature,
    };
  }

  signUrl(method: string, url: string): Record<string, string> {
    const parsed = new URL(url);
    if (parsed.origin !== new URL(this.gatewayUrl).origin)
      throw new Error("Refusing to sign a request for a different origin.");
    return this.signRequest(method, parsed.pathname + parsed.search);
  }

  async startRemote(
    request: StartRemoteRequest,
  ): Promise<RemoteRuntimeConnection> {
    const { workspaceKey, projectId, intent } = request;
    if (!WORKSPACE_KEY.test(workspaceKey))
      throw new SandboxGatewayError(403, "WORKSPACE_FORBIDDEN", "Cloudflare sandbox requires a valid workspace key.");
    if (!PROJECT_ID.test(projectId))
      throw new SandboxGatewayError(403, "WORKSPACE_FORBIDDEN", "Cloudflare sandbox requires an active project identity.");
    if (!INTENTS.has(intent))
      throw new SandboxGatewayError(403, "WORKSPACE_FORBIDDEN", "Cloudflare sandbox create requires a user intent.");
    const env = sandboxRuntimeEnvironment({
      ...request.runtimeEnv,
      DYAD_WORKSPACE_ID: workspaceKey,
    });
    const startedAt = this.now();
    const response = await this.send(
      `/v1/workspaces/${workspaceKey}/create`,
      "POST",
      JSON.stringify({ workspaceKey, projectId, intent, env }),
      120_000,
      request,
    );
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { code?: unknown };
      const code = typeof body.code === "string" ? body.code : "SANDBOX_CREATE_FAILED";
      throw new SandboxGatewayError(
        response.status === 429 ? 429 : 503,
        code,
        `Cloudflare sandbox create failed (${response.status}${code ? `, ${code}` : ""}).`,
      );
    }
    const result = (await response.json().catch(() => ({}))) as { sandboxId?: unknown; ready?: unknown };
    let sandboxIdValue = typeof result.sandboxId === "string" ? result.sandboxId : "";
    if (!sandboxIdValue && result.ready === true) {
      // Workers deployed before the `await sandboxId(...)` fix serialize the id as `{}`.
      // The id is only SHA-256(workspaceKey), so derive it rather than fail a ready sandbox.
      sandboxIdValue = createHash("sha256").update(workspaceKey).digest("hex");
      console.warn(JSON.stringify({ event: "sandbox_create_id_derived", workspace: workspaceKey.slice(0, 12) }));
    }
    if (!sandboxIdValue)
      throw new SandboxGatewayError(503, "SANDBOX_CREATE_INVALID", "Cloudflare sandbox create returned an invalid response.");
    const base = `${this.gatewayUrl}/v1/workspaces/${workspaceKey}`;
    return {
      baseUrl: `${base}/runtime`,
      signUrl: (method, url) => this.signUrl(method, url),
      previewBaseUrl: (appId) => {
        if (!Number.isSafeInteger(appId) || appId < 1)
          throw new Error("Invalid app id.");
        return `${base}/preview/${appId}`;
      },
      sandboxId: sandboxIdValue,
      createDurationMs: this.now() - startedAt,
    };
  }

  async destroyWorkspace(
    workspaceKey: string,
    context?: { caller?: string; traceId?: string; reason?: DestroyReason },
  ): Promise<void> {
    if (!WORKSPACE_KEY.test(workspaceKey)) throw new Error("Invalid workspace key.");
    let lastStatus = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await this.send(
          `/v1/workspaces/${workspaceKey}/destroy`,
          "POST",
          "{}",
          20_000,
          { ...context, reason: context?.reason ?? "destroy" },
        );
        lastStatus = response.status;
        if (response.ok) return;
      } catch {
        /* retry below */
      }
      if (attempt < 2)
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
    throw new Error(`Gateway workspace destroy failed (${lastStatus || "network"}).`);
  }

  /**
   * Runs a command inside the workspace's sandbox through the signed exec route. The Worker takes
   * only argv and cwd (no environment), so callers must not put long-lived secrets in argv.
   */
  async exec(
    workspaceKey: string,
    argv: string[],
    options: { cwd?: string; timeoutMs?: number } = {},
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    if (!WORKSPACE_KEY.test(workspaceKey))
      throw new SandboxGatewayError(
        403,
        "WORKSPACE_FORBIDDEN",
        "Cloudflare sandbox exec requires a valid workspace key.",
      );
    const cwd = options.cwd ?? "/workspace";
    if (cwd !== "/workspace" && !cwd.startsWith("/workspace/"))
      throw new SandboxGatewayError(
        403,
        "WORKSPACE_FORBIDDEN",
        "Cloudflare sandbox exec must run inside /workspace.",
      );
    const response = await this.send(
      `/v1/workspaces/${workspaceKey}/exec`,
      "POST",
      JSON.stringify({ argv, cwd }),
      options.timeoutMs ?? 120_000,
    );
    if (!response.ok)
      throw new SandboxGatewayError(
        503,
        "SANDBOX_EXEC_FAILED",
        `Cloudflare sandbox exec failed (${response.status}).`,
      );
    const body = (await response.json().catch(() => ({}))) as {
      exitCode?: unknown;
      stdout?: unknown;
      stderr?: unknown;
    };
    return {
      exitCode: Number.isInteger(body.exitCode) ? (body.exitCode as number) : -1,
      stdout: typeof body.stdout === "string" ? body.stdout : "",
      stderr: typeof body.stderr === "string" ? body.stderr : "",
    };
  }

  /** Writes files (paths relative to /workspace) through the signed files route. */
  async writeFiles(workspaceKey: string, files: Array<{ path: string; base64: string }>): Promise<void> {
    if (!WORKSPACE_KEY.test(workspaceKey))
      throw new SandboxGatewayError(403, "WORKSPACE_FORBIDDEN", "Cloudflare sandbox files require a valid workspace key.");
    if (files.some((file) => !file.path || file.path.startsWith("/") || file.path.split(/[\\/]/).includes("..")))
      throw new SandboxGatewayError(403, "WORKSPACE_FORBIDDEN", "Sandbox file paths must stay inside /workspace.");
    const response = await this.send(`/v1/workspaces/${workspaceKey}/files`, "PUT", JSON.stringify({ files }), 60_000);
    if (!response.ok) throw new SandboxGatewayError(503, "SANDBOX_FILES_FAILED", `Cloudflare sandbox file write failed (${response.status}).`);
  }

  /** Reads up to 200 files (paths relative to /workspace); missing files are simply absent from the result. */
  async readFiles(workspaceKey: string, paths: string[]): Promise<Array<{ path: string; base64: string }>> {
    if (!WORKSPACE_KEY.test(workspaceKey))
      throw new SandboxGatewayError(403, "WORKSPACE_FORBIDDEN", "Cloudflare sandbox files require a valid workspace key.");
    if (!paths.length || paths.length > 200 || paths.some((file) => !file || file.startsWith("/") || file.split(/[\\/]/).includes("..")))
      throw new SandboxGatewayError(403, "WORKSPACE_FORBIDDEN", "Sandbox file paths must stay inside /workspace.");
    const response = await this.send(`/v1/workspaces/${workspaceKey}/files`, "POST", JSON.stringify({ paths }), 60_000);
    if (!response.ok) throw new SandboxGatewayError(503, "SANDBOX_FILES_FAILED", `Cloudflare sandbox file read failed (${response.status}).`);
    const rows = (await response.json().catch(() => [])) as unknown;
    if (!Array.isArray(rows)) throw new SandboxGatewayError(503, "SANDBOX_FILES_FAILED", "Cloudflare sandbox file read returned an invalid response.");
    return rows.filter((row): row is { path: string; base64: string } => Boolean(row) && typeof (row as { path?: unknown }).path === "string" && typeof (row as { base64?: unknown }).base64 === "string");
  }

  async listWorkspaces(): Promise<
    Array<{ workspaceKey: string; createdAt: number; lastSeenAt: number }>
  > {
    const response = await this.send("/v1/workspaces", "GET");
    if (!response.ok)
      throw new Error(`Gateway workspace listing failed (${response.status}).`);
    const result = (await response.json().catch(() => ({}))) as {
      workspaces?: Array<{ workspaceKey?: unknown; createdAt?: unknown; lastSeenAt?: unknown }>;
    };
    if (!Array.isArray(result.workspaces))
      throw new Error("Gateway workspace listing returned an invalid response.");
    return result.workspaces.filter(
      (row): row is { workspaceKey: string; createdAt: number; lastSeenAt: number } =>
        typeof row.workspaceKey === "string" &&
        WORKSPACE_KEY.test(row.workspaceKey) &&
        Number.isFinite(row.createdAt) &&
        Number.isFinite(row.lastSeenAt),
    );
  }

  /** Per-route call statistics for the Step 3A evidence (count, failures, median, max). */
  stats(): Record<string, SandboxCallStat> {
    const result: Record<string, SandboxCallStat> = {};
    for (const [route, sample] of this.samples) {
      const sorted = [...sample.durations].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      const medianMs = sorted.length === 0 ? 0 : sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
      result[route] = {
        count: sorted.length,
        failures: sample.failures,
        medianMs,
        maxMs: sorted.at(-1) ?? 0,
        totalMs: sorted.reduce((sum, value) => sum + value, 0),
      };
    }
    return result;
  }

  private async send(
    route: string,
    method: string,
    body = "",
    timeoutMs = 30_000,
    trace?: { caller?: string; traceId?: string; reason?: DestroyReason },
  ): Promise<Response> {
    const label = `${method} ${routeLabel(route)}`;
    const startedAt = this.now();
    let status = 0;
    try {
      const response = await this.fetchImpl(`${this.gatewayUrl}${route}`, {
        method,
        headers: {
          ...this.signRequest(method, route),
          ...(body ? { "content-type": "application/json" } : {}),
          ...(trace?.caller ? { "x-seltra-caller": trace.caller } : {}),
          ...(trace?.traceId ? { "x-seltra-run-id": trace.traceId } : {}),
          ...(trace?.reason ? { "x-sandbox-destroy-reason": trace.reason } : {}),
        },
        ...(body ? { body } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = response.status;
      return response;
    } finally {
      const durationMs = this.now() - startedAt;
      const sample = this.samples.get(label) ?? { durations: [], failures: 0 };
      sample.durations.push(durationMs);
      if (status === 0 || status >= 400) sample.failures += 1;
      this.samples.set(label, sample);
      console.info(
        JSON.stringify({
          event: "sandbox_gateway_call",
          method,
          route: routeLabel(route),
          workspace: /^\/v1\/workspaces\/([a-f0-9]{12})\//i.exec(route)?.[1],
          status: status || "network_error",
          durationMs,
          ...(trace?.traceId ? { traceId: trace.traceId } : {}),
          ...(trace?.caller ? { caller: trace.caller } : {}),
        }),
      );
    }
  }
}

export function createExecutionProvider(
  env: NodeJS.ProcessEnv,
): WorkspaceExecutionProvider {
  const mode = (env.EXECUTION_PROVIDER ?? "host").trim() || "host";
  if (mode === "host") return { mode: "host", assertReady: async () => {} };
  if (mode === "cloudflare") return CloudflareSandboxProvider.fromEnv(env);
  throw new Error("EXECUTION_PROVIDER must be host or cloudflare.");
}
