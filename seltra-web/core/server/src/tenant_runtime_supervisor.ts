import { createHash, createHmac, randomBytes } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import type { SeltraSessionClaims } from "./seltra_backend_client.js";
import { signCreditIdentityToken } from "./credit_identity.js";
import type {
  ExecutionIntent,
  RemoteRuntimeConnection,
  WorkspaceExecutionProvider,
} from "./execution_provider.js";

export type TenantRuntime = {
  claims: SeltraSessionClaims;
  workspaceKey: string;
  baseUrl: string;
  rpcSecret: string;
  modelToken: string;
  /** Per-tenant key the runtime's image tool sends (SELTRA_ENGINE_API_KEY). */
  engineApiKey?: string;
  child: ChildProcess;
  touchedAt: number;
  activeSessions: number;
  /** Last model or engine call from the sandbox: a build in progress calls the model every few seconds to minutes. */
  modelCalledAt?: number;
  /** Present only when the runtime lives in a Cloudflare Sandbox (Step 3A). */
  remote?: RemoteRuntimeConnection;
};

/**
 * Stand-in for a ChildProcess when the runtime is remote. `exitCode` stays null while the
 * gateway considers the sandbox usable; the gateway never owns the remote process.
 */
function createRemoteHandle(): ChildProcess {
  const handle = {
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    pid: undefined,
    once() {
      return handle;
    },
    off() {
      return handle;
    },
    kill() {
      return true;
    },
  };
  return handle as unknown as ChildProcess;
}

export class TenantRuntimeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Options = {
  root: string;
  dataRoot: string;
  gatewayPort: number;
  maxActive: number;
  /** A workspace with no page connected is released after this long without activity. */
  idleMs: number;
  /**
   * A workspace whose page is still connected (a tab left open) is released after this long without activity, so an
   * open tab cannot hold a builder slot for hours. Defaults to idleMs. The page reconnects when the merchant returns.
   */
  connectedIdleMs?: number;
  /** True while a build turn runs for this workspace (the gateway's event sessions know); such a slot is never taken. */
  isBusy?: (runtime: TenantRuntime) => boolean;
  /** Told when a workspace's slot is released while pages may still be connected, so the gateway closes them. */
  onRelease?: (runtime: TenantRuntime, reason: SlotReleaseReason) => void;
  env: NodeJS.ProcessEnv;
  /** Defaults to the original disk/child-process execution. */
  executionProvider?: WorkspaceExecutionProvider;
  /**
   * Called once after a sandbox has been allocated and before the runtime is handed out, e.g. to
   * restore the saved application source into a fresh (empty) sandbox. A failure is logged and
   * never blocks the runtime.
   */
  onRemoteReady?: (runtime: TenantRuntime) => Promise<void>;
  /** Injected for tests; used to check that CORE_PUBLIC_URL (the sandbox's model gateway) answers. */
  fetchImpl?: typeof fetch;
};

export type SlotReleaseReason = "idle" | "reclaimed" | "destroyed" | "revoked";

/** A slot is only reclaimed for another merchant after this long without activity: one in active use keeps its slot. */
export const RECLAIM_MIN_IDLE_MS = 2 * 60_000;
/** A sandbox that called the model this recently is treated as building even between turns. */
export const MODEL_ACTIVITY_GRACE_MS = 3 * 60_000;
/** Close code sent to a page whose idle connection was released. The page reconnects when the merchant returns. */
export const WORKSPACE_IDLE_CLOSE_CODE = 4000;

/** A healthy probe is trusted for this long; a failed one is re-checked on the next request. */
const GATEWAY_PROBE_TTL_MS = 30_000;
const GATEWAY_PROBE_TIMEOUT_MS = 6_000;

/**
 * The sandbox calls the model gateway through CORE_PUBLIC_URL (in local dev a Cloudflare tunnel
 * to this machine). When that host is down every model call fails with an empty error body, which
 * surfaces as the opaque "AI_RetryError: Failed after 3 attempts. Last error: <none>". Probe
 * /healthz first so the builder gets an actionable error instead.
 */
export async function probePublicGateway(
  publicUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; detail: string }> {
  try {
    const response = await fetchImpl(`${publicUrl}/healthz`, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(GATEWAY_PROBE_TIMEOUT_MS),
    });
    if (response.status === 200) return { ok: true };
    const body = (await response.text().catch(() => "")).slice(0, 200);
    const cfCode = /error code:\s*(\d+)/i.exec(body)?.[1];
    return {
      ok: false,
      detail: `HTTP ${response.status}${cfCode ? ` (Cloudflare error ${cfCode})` : ""}`,
    };
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.name === "TimeoutError" ? "timed out" : error.message : "unreachable",
    };
  }
}

/** Upper bound for the restore hook so a slow GitHub clone cannot hold a request open forever. */
const REMOTE_READY_HOOK_TIMEOUT_MS = 120_000;

const STARTUP_TIMEOUT_MS = 60_000;
/** Sandbox allocation (container start + runtime bootstrap) is slower than a local spawn. */
const REMOTE_START_TIMEOUT_MS = 150_000;

/** Stable, workspace-bound secret material. HMAC keeps the service secret itself out of the sandbox. */
export function deriveWorkspaceSecret(
  serviceSecret: string,
  purpose: "rpc" | "model",
  workspaceKey: string,
  workspaceId: string,
): Buffer {
  return createHmac("sha256", serviceSecret).update(`seltra-sandbox:${purpose}:${workspaceKey}:${workspaceId}`).digest();
}

function reservePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not reserve a tenant runtime port."));
        return;
      }
      server.close((error) =>
        error ? reject(error) : resolve(address.port),
      );
    });
  });
}

function terminate(child: ChildProcess): void {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") {
    const result = spawnSync(
      "taskkill.exe",
      ["/PID", String(child.pid), "/T", "/F"],
      { stdio: "ignore", windowsHide: true },
    );
    if (result.error) child.kill();
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
}

function waitForExit(
  child: ChildProcess,
  timeoutMs: number,
): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null)
    return Promise.resolve(true);
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve(true);
      return;
    }
    let timer: NodeJS.Timeout;
    const finish = (exited: boolean) => {
      clearTimeout(timer);
      child.off("exit", onExit);
      child.off("error", onError);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const onError = () => finish(true);
    timer = setTimeout(() => finish(false), timeoutMs);
    child.once("exit", onExit);
    child.once("error", onError);
  });
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  terminate(child);
  const stopped = await waitForExit(child, 5_000);
  if (stopped) return;

  if (process.platform === "win32" && child.pid) {
    const result = spawnSync(
      "taskkill.exe",
      ["/PID", String(child.pid), "/T", "/F"],
      { stdio: "ignore", windowsHide: true },
    );
    if (result.error) child.kill("SIGKILL");
  } else if (child.pid) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
  const forceStopped = await waitForExit(child, 5_000);
  if (!forceStopped)
    throw new Error(`Tenant runtime process ${child.pid ?? "unknown"} did not exit.`);
}

export function runtimeEnvironment(
  env: NodeJS.ProcessEnv,
  values: {
    workspaceKey: string;
    userData: string;
    apps: string;
    temp: string;
    port: number;
    rpcSecret: string;
    secretsKey: string;
    modelToken: string;
    creditIdentityToken: string;
    engineApiKey: string;
    engineUrl: string;
    gatewayPort: number;
  },
): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  const systemKeys = [
    "PATH",
    "SystemRoot",
    "SYSTEMROOT",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "HOME",
    "APPDATA",
    "LOCALAPPDATA",
    "COMSPEC",
    "PATHEXT",
  ];
  for (const key of systemKeys) {
    if (env[key] !== undefined) result[key] = env[key];
  }
  for (const [key, value] of Object.entries(env)) {
    if (
      value !== undefined &&
      (/^(AI_|SELTRA_)/.test(key) ||
        [
          "NODE_ENV",
          "PREVIEW_BASE_DOMAIN",
          "PREVIEW_PUBLIC_SCHEME",
          "PREVIEW_PUBLIC_PORT",
          "GATEWAY_ALLOWED_ORIGINS",
          // Origins allowed to embed preview iframes. Without it the preview proxy
          // falls back to the Core origin only, and the dashboard (another origin)
          // gets a blocked, failed-frame preview.
          "WEB_RUNTIME_FRAME_ANCESTORS",
        ].includes(key)) &&
      !/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i.test(key)
    ) {
      result[key] = value;
    }
  }
  return {
    ...result,
    ...servicesPublicEnv(env),
    NODE_ENV: "production",
    DYAD_WEB_RUNTIME: "1",
    DYAD_WEB_RUNTIME_ENTRY: "1",
    DYAD_WORKSPACE_ID: values.workspaceKey,
    DYAD_USER_DATA: values.userData,
    DYAD_APPS_DIR: values.apps,
    DYAD_TMP_DIR: values.temp,
    RUNTIME_RPC_HOST: "127.0.0.1",
    RUNTIME_RPC_PORT: String(values.port),
    RUNTIME_RPC_SECRET: values.rpcSecret,
    RUNTIME_SECRETS_KEY: values.secretsKey,
    WORKSPACE_MODEL_TOKEN: values.modelToken,
    SELTRA_ENGINE_CREDIT_IDENTITY: values.creditIdentityToken,
    SELTRA_ENGINE_API_KEY: values.engineApiKey,
    SELTRA_ENGINE_URL: values.engineUrl,
    MODEL_GATEWAY_URL: `http://127.0.0.1:${values.gatewayPort}/v1`,
    PREVIEW_BASE_DOMAIN: env.PREVIEW_BASE_DOMAIN ?? "localhost",
    PREVIEW_PUBLIC_SCHEME:
      env.PREVIEW_PUBLIC_SCHEME ??
      (env.NODE_ENV === "production" ? "https" : "http"),
    PREVIEW_PUBLIC_PORT:
      env.PREVIEW_PUBLIC_PORT ??
      (env.NODE_ENV === "production" ? undefined : String(values.gatewayPort)),
    CI: "true",
    WEB_RUNTIME_FRAME_ANCESTORS:
      env.WEB_RUNTIME_FRAME_ANCESTORS?.trim() ||
      frameAncestorsFromOrigins(env.GATEWAY_ALLOWED_ORIGINS),
  };
}

/**
 * Public (browser-safe) address of Seltra Project Services for apps running in the sandbox preview. The per-app
 * publishable key is NOT here: the SDK fetches it from the services `bootstrap` endpoint using the preview origin.
 */
export function servicesPublicEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const base = (env.SELTRA_SERVICES_PUBLIC_URL || env.PUBLIC_API_URL || (env.NODE_ENV === "production" ? "" : env.NEST_INTERNAL_URL) || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) return {};
  const apiBase = base.replace(/\/api\/v5$/, "");
  return { VITE_SELTRA_SERVICES_URL: `${apiBase}/api/v5/app-services/v1` };
}

/** Space-separated origins allowed to embed previews, derived from the gateway's allowed origins. */
export function frameAncestorsFromOrigins(origins: string | undefined): string | undefined {
  const result = new Set<string>();
  for (const raw of (origins ?? "").split(",")) {
    try {
      if (raw.trim()) result.add(new URL(raw.trim()).origin);
    } catch {
      // Ignore a malformed origin; the proxy falls back to the Core origin.
    }
  }
  return result.size ? [...result].join(" ") : undefined;
}

async function getSecretsKey(filename: string): Promise<string> {
  await fs.mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
  try {
    const value = (await fs.readFile(filename, "utf8")).trim();
    if (!/^[a-f0-9]{64}$/.test(value))
      throw new Error("Stored tenant runtime secrets key has an invalid format.");
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const value = randomBytes(32).toString("hex");
  try {
    await fs.writeFile(filename, value, { flag: "wx", mode: 0o600 });
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return getSecretsKey(filename);
  }
}

async function waitForRuntime(port: number, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  let spawnError: Error | undefined;
  const onError = (error: Error) => {
    spawnError = error;
  };
  child.once("error", onError);
  try {
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || child.signalCode !== null)
        throw new Error(
          `Tenant runtime exited during startup (code ${child.exitCode ?? "none"}).`,
        );
      try {
        await new Promise<void>((resolve, reject) => {
          const socket = net.createConnection(port, "127.0.0.1");
          socket.once("connect", () => {
            socket.end();
            resolve();
          });
          socket.once("error", reject);
        });
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    throw new Error("Tenant runtime did not become ready within 60 seconds.");
  } finally {
    child.off("error", onError);
  }
}

export class TenantRuntimeSupervisor {
  private readonly runtimes = new Map<string, TenantRuntime>();
  private readonly starts = new Map<string, Promise<TenantRuntime>>();
  private readonly idleTimer: NodeJS.Timeout;
  private closed = false;
  private gatewayHealthyUntil = 0;

  constructor(private readonly options: Options) {
    this.idleTimer = setInterval(() => void this.collectIdle(), 30_000);
    this.idleTimer.unref();
  }

  async get(
    claims: SeltraSessionClaims,
    intent: ExecutionIntent = "user_send",
  ): Promise<TenantRuntime> {
    if (this.closed)
      throw new TenantRuntimeError(
        503,
        "RUNTIME_SUPERVISOR_CLOSED",
        "Tenant runtimes are shutting down.",
      );
    const active = this.runtimes.get(claims.workspaceId);
    if (active && active.child.exitCode === null) {
      this.assertIdentity(active, claims);
      // A running sandbox loses its model gateway if the public host goes down mid-session.
      if (active.remote) await this.assertPublicGateway();
      active.touchedAt = Date.now();
      return active;
    }
    if (active) this.remove(active);
    const pending = this.starts.get(claims.workspaceId);
    if (pending) {
      const runtime = await pending;
      this.assertIdentity(runtime, claims);
      runtime.touchedAt = Date.now();
      return runtime;
    }
    if (this.runtimes.size + this.starts.size >= this.options.maxActive)
      this.reclaimIdleSlot();
    if (this.runtimes.size + this.starts.size >= this.options.maxActive)
      throw new TenantRuntimeError(
        429,
        "WORKSPACE_CAPACITY",
        "Builder capacity is full. Try again shortly.",
      );
    const start = this.start(claims, intent);
    this.starts.set(claims.workspaceId, start);
    try {
      return await start;
    } finally {
      if (this.starts.get(claims.workspaceId) === start)
        this.starts.delete(claims.workspaceId);
    }
  }

  /** The workspace's runtime only when it is already running: never starts a sandbox. */
  running(claims: SeltraSessionClaims): TenantRuntime | undefined {
    const active = this.runtimes.get(claims.workspaceId);
    if (!active || active.child.exitCode !== null) return undefined;
    try {
      this.assertIdentity(active, claims);
    } catch {
      return undefined;
    }
    return active;
  }

  getByModelToken(token: string): TenantRuntime | undefined {
    for (const runtime of this.runtimes.values()) {
      if (runtime.modelToken === token && runtime.child.exitCode === null) {
        runtime.touchedAt = Date.now();
        runtime.modelCalledAt = runtime.touchedAt;
        return runtime;
      }
    }
    return undefined;
  }

  getByEngineApiKey(token: string): TenantRuntime | undefined {
    for (const runtime of this.runtimes.values()) {
      if (runtime.engineApiKey === token && runtime.child.exitCode === null) {
        runtime.touchedAt = Date.now();
        runtime.modelCalledAt = runtime.touchedAt;
        return runtime;
      }
    }
    return undefined;
  }

  /** Something the merchant did (a message from the page) counts as activity for the slot. */
  touch(runtime: TenantRuntime): void {
    runtime.touchedAt = Date.now();
  }

  /**
   * Frees the slot of every workspace that matches (a deleted store, or access the Backend revoked) and closes its
   * pages. Unlike idle release this ignores "busy": the workspace is going away. Returns how many were released.
   */
  releaseWorkspaces(match: (runtime: TenantRuntime) => boolean, reason: "destroyed" | "revoked"): number {
    const now = Date.now();
    let released = 0;
    for (const runtime of [...this.runtimes.values()]) {
      if (!match(runtime)) continue;
      this.releaseSlot(runtime, reason, now - runtime.touchedAt);
      released += 1;
    }
    return released;
  }

  /** How many workspaces hold a slot now, and the limit. For diagnostics. */
  usage(): { active: number; starting: number; max: number } {
    return { active: this.runtimes.size, starting: this.starts.size, max: this.options.maxActive };
  }

  retain(runtime: TenantRuntime): void {
    runtime.activeSessions += 1;
    runtime.touchedAt = Date.now();
  }

  release(runtime: TenantRuntime): void {
    runtime.activeSessions = Math.max(0, runtime.activeSessions - 1);
    runtime.touchedAt = Date.now();
  }

  async closeAll(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.idleTimer);
    await Promise.allSettled([...this.starts.values()]);
    const runtimes = [...this.runtimes.values()];
    this.runtimes.clear();
    // Remote sandboxes are not owned by this process; they sleep on their own inactivity timeout.
    await Promise.all(
      runtimes.filter((runtime) => !runtime.remote).map((runtime) => stopChild(runtime.child)),
    );
  }

  private assertIdentity(
    runtime: TenantRuntime,
    claims: SeltraSessionClaims,
  ): void {
    if (
      runtime.workspaceKey !== claims.coreWorkspaceKey ||
      runtime.claims.sub !== claims.sub
    ) {
      throw new TenantRuntimeError(
        403,
        "WORKSPACE_IDENTITY_MISMATCH",
        "Workspace identity does not match the active runtime.",
      );
    }
    // The slug is a label the owner may rename while the runtime is alive: follow it instead of locking the
    // owner out of their own workspace.
    if (runtime.claims.storeSlug !== claims.storeSlug)
      runtime.claims = { ...runtime.claims, storeSlug: claims.storeSlug };
  }

  /**
   * A remote (sandbox) runtime that answered "waking" or went away is dropped so the next `get`
   * allocates it again. The create call is idempotent on the Worker side, so this never starts a
   * second container for the same workspace.
   */
  revive(runtime: TenantRuntime): void {
    if (!runtime.remote) return;
    this.remove(runtime);
  }

  private async start(
    claims: SeltraSessionClaims,
    intent: ExecutionIntent,
  ): Promise<TenantRuntime> {
    if (!/^[a-f0-9]{12}$/.test(claims.coreWorkspaceKey))
      throw new TenantRuntimeError(
        403,
        "WORKSPACE_FORBIDDEN",
        "Workspace key is invalid.",
      );
    const provider = this.options.executionProvider;
    const remoteMode = provider?.mode === "cloudflare";
    // Remote runtimes listen inside the sandbox; no local port is needed.
    const port = remoteMode ? 0 : await reservePort();
    const workspaceHash = createHash("sha256")
      .update(claims.workspaceId)
      .digest("hex")
      .slice(0, 20);
    const workspaceRoot = path.join(
      this.options.dataRoot,
      `${claims.coreWorkspaceKey}-${workspaceHash}`,
    );
    const userData = path.join(workspaceRoot, "userData");
    const apps = path.join(workspaceRoot, "apps");
    const temp = path.join(workspaceRoot, "tmp");
    // The gateway's disk is not the workspace in sandbox mode; only the host path creates directories.
    if (!remoteMode)
      await Promise.all(
        [userData, apps, temp, path.join(workspaceRoot, "logs")].map((dir) =>
          fs.mkdir(dir, { recursive: true }),
        ),
      );
    const secretsKey = await getSecretsKey(
      path.join(
        this.options.dataRoot,
        ".control",
        `${claims.coreWorkspaceKey}-${workspaceHash}.secrets-key`,
      ),
    );
    let rpcSecret = randomBytes(32).toString("hex");
    let modelToken = randomBytes(32).toString("base64url");
    const serviceSecret = this.options.env.CORE_SERVICE_SECRET;
    const internalUrl = this.options.env.NEST_INTERNAL_URL?.trim();
    if (!serviceSecret)
      throw new TenantRuntimeError(
        503,
        "CREDIT_IDENTITY_NOT_CONFIGURED",
        "Core service identity signing is not configured.",
      );
    // A sandbox outlives the gateway process: it keeps running (and keeps the secrets it was started with)
    // while the gateway restarts, redeploys or another instance takes over. Random per-start secrets would
    // make every such sandbox unreachable (the runtime answers 401) until it idles out. So for sandboxes the
    // secrets are derived from the service secret and the workspace identity: any gateway instance computes
    // the same values, and a different workspace can never compute them.
    if (remoteMode) {
      rpcSecret = deriveWorkspaceSecret(serviceSecret, "rpc", claims.coreWorkspaceKey, claims.workspaceId).toString("hex");
      modelToken = deriveWorkspaceSecret(serviceSecret, "model", claims.coreWorkspaceKey, claims.workspaceId).toString("base64url");
    }
    if (!internalUrl)
      throw new TenantRuntimeError(
        503,
        "ENGINE_URL_NOT_CONFIGURED",
        "The Seltra Engine internal URL is not configured.",
      );
    const engineUrl = new URL("/v1", internalUrl).toString().replace(/\/$/, "");
    let entitlementResponse: Response;
    try {
      entitlementResponse = await fetch(
        `${internalUrl.replace(/\/$/, "")}/api/v5/internal/core/entitlement/${encodeURIComponent(claims.workspaceId)}`,
        {
          headers: { "x-core-service-secret": serviceSecret },
          signal: AbortSignal.timeout(12_000),
        },
      );
    } catch {
      throw new TenantRuntimeError(
        503,
        "ENGINE_KEY_UNAVAILABLE",
        "The workspace Seltra Engine key could not be retrieved.",
      );
    }
    const entitlement = await entitlementResponse.json().catch(() => null) as { active?: unknown; userId?: unknown; tenantId?: unknown; engineApiKey?: unknown } | null;
    if (
      !entitlementResponse.ok ||
      entitlement?.active !== true ||
      entitlement.userId !== claims.sub ||
      entitlement.tenantId !== claims.workspaceId ||
      typeof entitlement.engineApiKey !== "string" ||
      !/^sk_seltra_[A-Za-z0-9_-]{40,}$/.test(entitlement.engineApiKey)
    )
      throw new TenantRuntimeError(
        503,
        "ENGINE_KEY_UNAVAILABLE",
        "The workspace Seltra Engine key could not be verified.",
      );
    const creditIdentityToken = signCreditIdentityToken({
      userId: claims.sub,
      tenantId: claims.workspaceId,
      secret: serviceSecret,
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });
    if (remoteMode && provider?.startRemote) {
      return this.startRemote(provider, claims, intent, {
        secretsKey,
        rpcSecret,
        modelToken,
        creditIdentityToken,
        engineApiKey: entitlement.engineApiKey,
        engineUrl,
      });
    }
    const runtimeEntry = path.join(
      this.options.root,
      "dist",
      "runtime",
      "runtime_main.js",
    );
    const nativeHook = path.join(
      this.options.root,
      "scripts",
      "web",
      "native-require-hook.cjs",
    );
    const child = spawn(
      process.execPath,
      ["--require", nativeHook, runtimeEntry],
      {
        cwd: this.options.root,
        env: runtimeEnvironment(this.options.env, {
          workspaceKey: claims.coreWorkspaceKey,
          userData,
          apps,
          temp,
          port,
          rpcSecret,
          secretsKey,
          modelToken,
          creditIdentityToken,
          engineApiKey: entitlement.engineApiKey,
          engineUrl,
          gatewayPort: this.options.gatewayPort,
        }),
        stdio: ["ignore", "inherit", "inherit"],
        windowsHide: true,
      },
    );
    const runtime: TenantRuntime = {
      claims,
      workspaceKey: claims.coreWorkspaceKey,
      baseUrl: `http://127.0.0.1:${port}`,
      rpcSecret,
      modelToken,
      engineApiKey: entitlement.engineApiKey,
      child,
      touchedAt: Date.now(),
      activeSessions: 0,
    };
    try {
      await waitForRuntime(port, child);
    } catch (error) {
      terminate(child);
      throw new TenantRuntimeError(
        503,
        "WORKSPACE_RUNTIME_UNAVAILABLE",
        error instanceof Error
          ? error.message
          : "Tenant runtime could not be started.",
      );
    }
    this.runtimes.set(claims.workspaceId, runtime);
    child.once("exit", () => this.remove(runtime));
    console.info(
      JSON.stringify({
        event: "tenant_runtime_ready",
        workspaceId: claims.workspaceId,
        coreWorkspaceKey: claims.coreWorkspaceKey,
        runtimePort: port,
      }),
    );
    return runtime;
  }

  private async startRemote(
    provider: WorkspaceExecutionProvider,
    claims: SeltraSessionClaims,
    intent: ExecutionIntent,
    values: {
      secretsKey: string;
      rpcSecret: string;
      modelToken: string;
      creditIdentityToken: string;
      engineApiKey: string;
      engineUrl: string;
    },
  ): Promise<TenantRuntime> {
    const publicUrl = this.options.env.CORE_PUBLIC_URL?.trim().replace(/\/+$/, "");
    if (!publicUrl || !/^https:\/\//.test(publicUrl))
      throw new TenantRuntimeError(
        503,
        "CORE_PUBLIC_URL_NOT_CONFIGURED",
        "Sandbox execution needs CORE_PUBLIC_URL (https) so the sandbox can reach the model gateway.",
      );
    await this.assertPublicGateway();
    // Start from the same environment the local runtime gets, then repoint everything that named
    // this machine. SELTRA_ENGINE_URL stays unset unless a publicly reachable engine URL is configured
    // (a Cloudflare container cannot reach localhost:3001).
    const base = runtimeEnvironment(this.options.env, {
      workspaceKey: claims.coreWorkspaceKey,
      userData: "/workspace/userData",
      apps: "/workspace/apps",
      temp: "/workspace/tmp",
      port: 8787,
      rpcSecret: values.rpcSecret,
      secretsKey: values.secretsKey,
      modelToken: values.modelToken,
      creditIdentityToken: values.creditIdentityToken,
      engineApiKey: values.engineApiKey,
      engineUrl: values.engineUrl,
      gatewayPort: this.options.gatewayPort,
    });
    const sandboxEngineUrl = this.options.env.SANDBOX_ENGINE_URL?.trim();
    const runtimeEnv: Record<string, string | undefined> = {
      ...base,
      MODEL_GATEWAY_URL: `${publicUrl}/v1`,
      SELTRA_ENGINE_URL: sandboxEngineUrl || undefined,
    };
    const startedAt = Date.now();
    const remote = await withDeadline(
      "sandbox_allocate",
      REMOTE_START_TIMEOUT_MS,
      provider.startRemote!({
        workspaceKey: claims.coreWorkspaceKey,
        projectId: claims.workspaceId,
        intent,
        runtimeEnv,
        caller: "tenant_runtime_supervisor",
      }),
    ).catch((error: unknown) => {
      if (error instanceof TenantRuntimeError) throw error;
      const status =
        typeof (error as { status?: unknown })?.status === "number"
          ? (error as { status: number }).status
          : 503;
      const code =
        typeof (error as { code?: unknown })?.code === "string"
          ? (error as { code: string }).code
          : "WORKSPACE_RUNTIME_UNAVAILABLE";
      throw new TenantRuntimeError(
        status === 429 ? 429 : 503,
        code,
        error instanceof Error ? error.message : "Sandbox could not be started.",
      );
    });
    const runtime: TenantRuntime = {
      claims,
      workspaceKey: claims.coreWorkspaceKey,
      baseUrl: remote.baseUrl,
      rpcSecret: values.rpcSecret,
      modelToken: values.modelToken,
      engineApiKey: values.engineApiKey,
      child: createRemoteHandle(),
      touchedAt: Date.now(),
      activeSessions: 0,
      remote,
    };
    this.runtimes.set(claims.workspaceId, runtime);
    if (this.options.onRemoteReady) {
      const hookStartedAt = Date.now();
      await withDeadline(
        "sandbox_ready_hook",
        REMOTE_READY_HOOK_TIMEOUT_MS,
        this.options.onRemoteReady(runtime),
      ).catch((error: unknown) => {
        console.warn(
          JSON.stringify({
            event: "sandbox_ready_hook_failed",
            workspaceId: claims.workspaceId,
            durationMs: Date.now() - hookStartedAt,
            message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
          }),
        );
      });
    }
    console.info(
      JSON.stringify({
        event: "tenant_runtime_ready",
        provider: provider.mode,
        workspaceId: claims.workspaceId,
        coreWorkspaceKey: claims.coreWorkspaceKey,
        intent,
        allocateMs: Date.now() - startedAt,
        gatewayCreateMs: remote.createDurationMs,
      }),
    );
    return runtime;
  }

  private remove(runtime: TenantRuntime): void {
    if (this.runtimes.get(runtime.claims.workspaceId) === runtime)
      this.runtimes.delete(runtime.claims.workspaceId);
  }

  private async assertPublicGateway(): Promise<void> {
    const publicUrl = this.options.env.CORE_PUBLIC_URL?.trim().replace(/\/+$/, "");
    if (!publicUrl || Date.now() < this.gatewayHealthyUntil) return;
    const result = await probePublicGateway(publicUrl, this.options.fetchImpl);
    if (result.ok) {
      this.gatewayHealthyUntil = Date.now() + GATEWAY_PROBE_TTL_MS;
      return;
    }
    console.error(
      JSON.stringify({ event: "model_gateway_unreachable", publicUrl, detail: result.detail }),
    );
    throw new TenantRuntimeError(
      503,
      "MODEL_GATEWAY_UNREACHABLE",
      `The build sandbox cannot reach Core at ${publicUrl} (${result.detail}), so the AI model cannot be called. ` +
        "In local development, start the Cloudflare tunnel that serves this host, then retry.",
    );
  }

  /** Building now: a turn is running, or the sandbox called the model within the grace period. */
  private busy(runtime: TenantRuntime, now: number): boolean {
    if (runtime.modelCalledAt !== undefined && now - runtime.modelCalledAt < MODEL_ACTIVITY_GRACE_MS) return true;
    try {
      return Boolean(this.options.isBusy?.(runtime));
    } catch {
      return true;
    }
  }

  private async collectIdle(): Promise<void> {
    const now = Date.now();
    const connectedIdleMs = this.options.connectedIdleMs ?? this.options.idleMs;
    for (const runtime of [...this.runtimes.values()]) {
      const idleFor = now - runtime.touchedAt;
      const limit = runtime.activeSessions === 0 ? this.options.idleMs : connectedIdleMs;
      if (idleFor >= limit && !this.busy(runtime, now)) this.releaseSlot(runtime, "idle", idleFor);
    }
  }

  /**
   * At capacity, take the slot of the workspace idle the longest (never one that is building, never one used in the
   * last RECLAIM_MIN_IDLE_MS). Its sandbox is untouched and its work is saved; its page reconnects when the merchant
   * returns. Without this, a few tabs left open filled every slot and turned everyone else away.
   */
  private reclaimIdleSlot(): boolean {
    const now = Date.now();
    let oldest: TenantRuntime | undefined;
    for (const runtime of this.runtimes.values()) {
      if (now - runtime.touchedAt < RECLAIM_MIN_IDLE_MS || this.busy(runtime, now)) continue;
      if (!oldest || runtime.touchedAt < oldest.touchedAt) oldest = runtime;
    }
    if (!oldest) return false;
    this.releaseSlot(oldest, "reclaimed", now - oldest.touchedAt);
    return true;
  }

  private releaseSlot(runtime: TenantRuntime, reason: SlotReleaseReason, idleForMs: number): void {
    this.remove(runtime);
    console.info(
      JSON.stringify({
        event: "workspace_slot_released",
        reason,
        workspaceId: runtime.claims.workspaceId,
        connectedPages: runtime.activeSessions,
        idleForMs,
        active: this.runtimes.size,
        max: this.options.maxActive,
      }),
    );
    if (runtime.activeSessions > 0) {
      try {
        this.options.onRelease?.(runtime, reason);
      } catch (error) {
        console.warn(JSON.stringify({ event: "workspace_slot_release_hook_failed", message: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
      }
    }
    // A remote sandbox stops itself after its own inactivity timeout; the gateway only forgets it.
    if (!runtime.remote) terminate(runtime.child);
  }
}

async function withDeadline<T>(
  label: string,
  ms: number,
  promise: Promise<T>,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`timeout:${label}:${ms}ms`)),
      ms,
    );
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
