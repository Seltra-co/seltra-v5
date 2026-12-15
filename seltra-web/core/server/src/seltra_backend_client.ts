import { jwtVerify } from "jose";
import type { MeteringRates, RunUsageItem } from "./run_budget.js";

export type SeltraSessionClaims = {
  sub: string;
  email: string;
  workspaceId: string;
  creditWorkspaceId?: string;
  coreWorkspaceKey: string;
  storeSlug: string;
  plan: string;
};

export type SeltraEntitlement = SeltraSessionClaims & {
  active: boolean;
  reason?: string;
  engineApiKey: string;
  expiresAt: number;
};

export type UsageReservation = {
  reservationId: string;
  tenantId: string;
  workspaceId: string;
  userId: string;
  runId: string;
  role: "reasoning" | "default" | "fast" | "vision" | "image";
  maxTokensIn: number;
  maxTokensOut: number;
};

export type UsageSettlement = Omit<
  UsageReservation,
  "runId" | "maxTokensIn" | "maxTokensOut"
> & {
  tokensIn: number;
  tokensOut: number;
  /** Part of tokensIn served from the model's prompt cache; the Backend bills it at a reduced rate. */
  cachedTokensIn?: number;
  ok: boolean;
};

export class SeltraBackendError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Safe recovery details the Backend returned (for example `latestVersion` after a plan conflict). */
    readonly details: { latestVersion?: number } = {},
  ) {
    super(message);
  }
}

const ENTITLEMENT_TTL_MS = 60_000;
const MAX_ENTITLEMENTS = 256;
const MAX_BACKEND_ATTEMPTS = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function parseIdentity(
  value: unknown,
): SeltraSessionClaims | undefined {
  if (!isRecord(value)) return undefined;
  const claims = value;
  if (
    typeof claims.sub !== "string" ||
    !claims.sub ||
    typeof claims.email !== "string" ||
    typeof claims.workspaceId !== "string" ||
    !claims.workspaceId ||
    typeof claims.coreWorkspaceKey !== "string" ||
    !/^[a-f0-9]{12}$/.test(claims.coreWorkspaceKey) ||
    typeof claims.storeSlug !== "string" ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(claims.storeSlug) ||
    typeof claims.plan !== "string" ||
    (claims.creditWorkspaceId !== undefined &&
      typeof claims.creditWorkspaceId !== "string")
  ) {
    return undefined;
  }
  return {
    sub: claims.sub,
    email: claims.email,
    workspaceId: claims.workspaceId,
    ...(typeof claims.creditWorkspaceId === "string"
      ? { creditWorkspaceId: claims.creditWorkspaceId }
      : {}),
    coreWorkspaceKey: claims.coreWorkspaceKey,
    storeSlug: claims.storeSlug,
    plan: claims.plan,
  };
}

export class SeltraBackendClient {
  private readonly entitlementCache = new Map<string, SeltraEntitlement>();
  private readonly entitlementInflight = new Map<
    string,
    Promise<SeltraEntitlement>
  >();

  constructor(
    private readonly options: {
      tokenSecret: string;
      serviceSecret: string;
      internalUrl: string;
      fetchImpl?: typeof fetch;
      now?: () => number;
    },
  ) {}

  async authenticate(token: string): Promise<SeltraSessionClaims> {
    let claims: SeltraSessionClaims | undefined;
    try {
      const verified = await jwtVerify(
        token,
        new TextEncoder().encode(this.options.tokenSecret),
        {
          algorithms: ["HS256"],
          issuer: "seltra-api",
          audience: "seltra-core",
        },
      );
      claims = parseIdentity(verified.payload);
    } catch {
      throw new SeltraBackendError(
        401,
        "UNAUTHORIZED",
        "Authentication is required.",
      );
    }
    if (!claims)
      throw new SeltraBackendError(
        401,
        "UNAUTHORIZED",
        "Authentication is required.",
      );
    await this.assertEntitlement(claims);
    return claims;
  }

  async assertEntitlement(
    claims: SeltraSessionClaims,
  ): Promise<SeltraEntitlement> {
    const now = this.options.now?.() ?? Date.now();
    const cached = this.entitlementCache.get(claims.workspaceId);
    if (cached && cached.expiresAt > now && this.matchesClaims(cached, claims)) {
      return cached;
    }
    if (cached) this.entitlementCache.delete(claims.workspaceId);

    const inflightKey = JSON.stringify([
      claims.workspaceId,
      claims.sub,
      claims.email,
      claims.coreWorkspaceKey,
      claims.storeSlug,
      claims.creditWorkspaceId,
      claims.plan,
    ]);
    const existing = this.entitlementInflight.get(inflightKey);
    if (existing) return existing;

    const pending = this.fetchEntitlement(claims, now);
    this.entitlementInflight.set(inflightKey, pending);
    try {
      return await pending;
    } finally {
      if (this.entitlementInflight.get(inflightKey) === pending)
        this.entitlementInflight.delete(inflightKey);
    }
  }

  private async fetchEntitlement(
    claims: SeltraSessionClaims,
    now: number,
  ): Promise<SeltraEntitlement> {
    const entitlement = await this.request<unknown>(
      `entitlement/${encodeURIComponent(claims.workspaceId)}`,
      { method: "GET" },
    );
    if (
      !isRecord(entitlement) ||
      entitlement.userId !== claims.sub ||
      entitlement.coreWorkspaceKey !== claims.coreWorkspaceKey
    ) {
      this.invalidate(claims.workspaceId);
      throw new SeltraBackendError(
        403,
        "WORKSPACE_FORBIDDEN",
        "Builder token does not match this workspace.",
      );
    }
    if (entitlement.active !== true) {
      this.invalidate(claims.workspaceId);
      throw new SeltraBackendError(
        403,
        "WORKSPACE_INACTIVE",
        "Builder access is not active for this workspace.",
      );
    }
    if (
      typeof entitlement.engineApiKey !== "string" ||
      !/^sk_seltra_[A-Za-z0-9_-]{40,}$/.test(entitlement.engineApiKey)
    ) {
      throw new SeltraBackendError(
        503,
        "ENGINE_KEY_UNAVAILABLE",
        "A workspace-scoped Seltra Engine key is unavailable.",
      );
    }

    // The store slug is a mutable label (the owner can rename the subdomain before publishing), not part of
    // the workspace identity: workspace id, owner and workspace key above bind the token. The backend's current
    // slug is authoritative, so a token minted before a rename keeps working.
    const currentSlug =
      typeof entitlement.storeSlug === "string" &&
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entitlement.storeSlug)
        ? entitlement.storeSlug
        : claims.storeSlug;
    const entry: SeltraEntitlement = {
      ...claims,
      storeSlug: currentSlug,
      active: true,
      ...(typeof entitlement.reason === "string"
        ? { reason: entitlement.reason }
        : {}),
      engineApiKey: entitlement.engineApiKey,
      expiresAt: now + ENTITLEMENT_TTL_MS,
    };
    this.rememberEntitlement(entry);
    return entry;
  }

  private matchesClaims(
    entitlement: SeltraEntitlement,
    claims: SeltraSessionClaims,
  ): boolean {
    return (
      entitlement.sub === claims.sub &&
      entitlement.email === claims.email &&
      entitlement.workspaceId === claims.workspaceId &&
      entitlement.coreWorkspaceKey === claims.coreWorkspaceKey &&
      entitlement.creditWorkspaceId === claims.creditWorkspaceId &&
      entitlement.plan === claims.plan
    );
  }

  async redeemWsTicket(ticket: string): Promise<{
    claims: SeltraSessionClaims;
    engineApiKey: string;
  }> {
    const value = await this.request<unknown>("ws-ticket/redeem", {
      method: "POST",
      body: JSON.stringify({ ticket }),
    });
    const claims = parseIdentity(
      isRecord(value)
        ? {
            sub: value.userId,
            email: value.email,
            workspaceId: value.workspaceId,
            creditWorkspaceId: value.creditWorkspaceId,
            coreWorkspaceKey: value.coreWorkspaceKey,
            storeSlug: value.storeSlug,
            plan: value.plan,
          }
        : value,
    );
    if (
      !claims ||
      !isRecord(value) ||
      typeof value.engineApiKey !== "string" ||
      !/^sk_seltra_[A-Za-z0-9_-]{40,}$/.test(value.engineApiKey)
    ) {
      throw new SeltraBackendError(
        401,
        "WS_TICKET_INVALID",
        "Websocket ticket is invalid or expired.",
      );
    }
    this.rememberEntitlement({
      ...claims,
      active: true,
      engineApiKey: value.engineApiKey,
      expiresAt: (this.options.now?.() ?? Date.now()) + ENTITLEMENT_TTL_MS,
    });
    return { claims, engineApiKey: value.engineApiKey };
  }

  async reserveUsage(
    reservation: UsageReservation,
  ): Promise<{ balance: number }> {
    const result = await this.request<unknown>("usage/reserve", {
      method: "POST",
      body: JSON.stringify(reservation),
    });
    if (
      !isRecord(result) ||
      !Number.isSafeInteger(result.balance) ||
      (result.balance as number) < 0
    ) {
      throw new SeltraBackendError(
        503,
        "USAGE_RESERVATION_UNAVAILABLE",
        "Usage could not be reserved.",
      );
    }
    return { balance: result.balance as number };
  }

  async settleUsage(settlement: UsageSettlement): Promise<{ balance?: number }> {
    const result = await this.request<unknown>("usage/settle", {
      method: "POST",
      body: JSON.stringify(settlement),
    });
    if (!isRecord(result))
      throw new SeltraBackendError(
        503,
        "USAGE_SETTLEMENT_UNAVAILABLE",
        "Usage settlement could not be confirmed.",
      );
    if (
      result.balance !== undefined &&
      (!Number.isSafeInteger(result.balance) || (result.balance as number) < 0)
    ) {
      throw new SeltraBackendError(
        503,
        "USAGE_SETTLEMENT_UNAVAILABLE",
        "Usage settlement returned an invalid balance.",
      );
    }
    return typeof result.balance === "number"
      ? { balance: result.balance }
      : {};
  }

  /** One credit hold for a whole run (see run_budget.ts). */
  async reserveRunBudget(input: {
    reservationId: string;
    tenantId: string;
    workspaceId: string;
    userId: string;
    runId: string;
    requestedCredits: number;
  }): Promise<{ held: number; balance: number; rates: MeteringRates }> {
    const result = await this.request<unknown>("usage/run/reserve", {
      method: "POST",
      body: JSON.stringify(input),
    });
    if (
      !isRecord(result) ||
      !Number.isSafeInteger(result.held) ||
      (result.held as number) < 1 ||
      !Number.isSafeInteger(result.balance) ||
      !isRecord(result.rates)
    ) {
      throw new SeltraBackendError(503, "USAGE_RESERVATION_UNAVAILABLE", "Usage could not be reserved.");
    }
    return {
      held: result.held as number,
      balance: result.balance as number,
      rates: result.rates as unknown as MeteringRates,
    };
  }

  async settleRunBudget(input: {
    reservationId: string;
    tenantId: string;
    workspaceId: string;
    userId: string;
    items: RunUsageItem[];
  }): Promise<unknown> {
    const result = await this.request<unknown>("usage/run/settle", {
      method: "POST",
      body: JSON.stringify(input),
    });
    if (!isRecord(result) || result.recorded !== true)
      throw new SeltraBackendError(503, "USAGE_SETTLEMENT_UNAVAILABLE", "Usage settlement could not be confirmed.");
    return result;
  }

  invalidate(workspaceId: string): void {
    this.entitlementCache.delete(workspaceId);
  }

  private rememberEntitlement(entry: SeltraEntitlement): void {
    this.entitlementCache.delete(entry.workspaceId);
    while (this.entitlementCache.size >= MAX_ENTITLEMENTS) {
      const oldest = this.entitlementCache.keys().next().value;
      if (oldest === undefined) break;
      this.entitlementCache.delete(oldest);
    }
    this.entitlementCache.set(entry.workspaceId, entry);
  }

  /** Where an app's source is saved (private GitHub repository) and the last confirmed push. */
  async repositoryInfo(input: {
    userId: string;
    workspaceKey: string;
    coreAppId: number;
    register?: { name: string; corePath?: string };
  }): Promise<{
    name: string;
    coreAppId: number;
    githubRepoFullName: string | null;
    githubDefaultBranch: string;
    lastPushedSha: string | null;
    corePath?: string | null;
  }> {
    try {
      return await this.request("publish/repository-info", {
        method: "POST",
        body: JSON.stringify(input),
      });
    } catch (error) {
      // A Backend deployed before `register` existed refuses the unknown field with a 400. Ask again without it, so a
      // deploy in either order never stops saves.
      if (!input.register || !(error instanceof SeltraBackendError) || error.status !== 400) throw error;
      const { register: _register, ...plain } = input;
      return this.request("publish/repository-info", {
        method: "POST",
        body: JSON.stringify(plain),
      });
    }
  }

  async repositorySaved(input: {
    userId: string;
    workspaceKey: string;
    coreAppId: number;
    githubRepoId: string;
    githubRepoFullName: string;
    githubRepoVisibility: "private";
    githubDefaultBranch: string;
  }): Promise<void> {
    await this.request("publish/repository-saved", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  /** `lastPushedSha` only advances for a COMPLETE push that GitHub has confirmed. */
  async pushResult(input: {
    userId: string;
    workspaceKey: string;
    coreAppId: number;
    sha?: string;
    kind: "COMPLETE" | "INTERRUPTED";
    error?: string;
  }): Promise<void> {
    await this.request("github/push-result", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  /** Build evidence observed in the sandbox for a run (idempotent per run: repeated calls store nothing new). */
  async recordRunEvidence(input: {
    userId: string;
    workspaceKey: string;
    runId: string;
    coreAppId: number;
    build: { executed: boolean; exitCode: number; durationMs: number; command: string };
    manifest: { verified: boolean; pagesRouted: boolean; assetsVerified: boolean; packageScriptsValid: boolean; mismatches: string[] };
    browserQa: import("./run_evidence.js").BrowserQaEvidence;
    files: Array<{ path: string; bytes: number; sha256: string }>;
  }): Promise<{ recorded: boolean; reason?: string; files?: number }> {
    return this.request("run-evidence", { method: "POST", body: JSON.stringify(input) });
  }

  /** Neon journal for save points (workspace_persistence_operations). Idempotent per operationId. */
  async persistenceBegin(input: { userId: string; workspaceKey: string; operationId: string; reason: string }): Promise<{ status?: string; idempotent?: boolean }> {
    return this.request("workspace-persistence/begin", { method: "POST", body: JSON.stringify(input) });
  }

  async persistenceTransition(input: Record<string, unknown>): Promise<unknown> {
    return this.request("workspace-persistence/transition", { method: "POST", body: JSON.stringify(input) });
  }

  async persistenceLatest(input: { workspaceKey: string }): Promise<{
    status?: string;
    operationId?: string;
    snapshotVersion?: string;
    manifestKey?: string;
    bundleKey?: string;
    bundleSha256?: string;
    githubRevisions?: Record<string, string>;
  }> {
    return this.request("workspace-persistence/latest", { method: "POST", body: JSON.stringify(input) });
  }

  /**
   * The gateway saw the agent finish a turn: record it on the run itself, so a browser that reloads
   * before it could persist the same fact still restores a finished build as finished. Idempotent per key.
   */
  async recordRunEvent(runId: string, event: { type: string; phase?: string; payload?: Record<string, unknown>; eventKey: string }): Promise<void> {
    const response = await (this.options.fetchImpl ?? fetch)(
      `${this.options.internalUrl.replace(/\/+$/, "")}/api/v5/runs/internal/${encodeURIComponent(runId)}/events`,
      {
        method: "POST",
        headers: { "x-core-service-secret": this.options.serviceSecret, "content-type": "application/json" },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(12_000),
      },
    );
    if (!response.ok) throw new SeltraBackendError(response.status, "RUN_EVENT_REJECTED", "Backend rejected the run event.");
  }

  /** The merchant's own Figma access token, renewed by the backend when needed; null when they have not connected. */
  async figmaAccessToken(userId: string): Promise<string | null> {
    try {
      const result = await this.request<{ accessToken?: string }>("figma/token", { method: "POST", body: JSON.stringify({ userId }) });
      return typeof result.accessToken === "string" && result.accessToken ? result.accessToken : null;
    } catch (error) {
      if (error instanceof SeltraBackendError && error.status === 404) return null;
      throw error;
    }
  }

  /** Figma refused the merchant's token (revoked in Figma): forget it so the next import asks to connect. */
  async forgetFigma(userId: string): Promise<void> {
    await this.request("figma/forget", { method: "POST", body: JSON.stringify({ userId }) });
  }

  /** Publish bookkeeping routes (begin, progress, finish, status, history...). Same secret and retry rules. */
  async publishCall<T = Record<string, unknown>>(route: string, payload: Record<string, unknown>): Promise<T> {
    return this.request<T>(`publish/${route}`, { method: "POST", body: JSON.stringify(payload) });
  }

  /** Project Brief RPC (versions, approval, hand-off); the Backend is the authoritative store. */
  async briefCall<T = Record<string, unknown>>(route: string, payload: Record<string, unknown>): Promise<T> {
    return this.request<T>(`brief/${route}`, { method: "POST", body: JSON.stringify(payload) });
  }

  private async request<T>(
    route: string,
    init: { method: "GET" | "POST"; body?: string },
  ): Promise<T> {
    const fetchImpl = this.options.fetchImpl ?? fetch;
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_BACKEND_ATTEMPTS; attempt += 1) {
      try {
        const response = await fetchImpl(
          `${this.options.internalUrl.replace(/\/+$/, "")}/api/v5/internal/core/${route}`,
          {
            method: init.method,
            headers: {
              "x-core-service-secret": this.options.serviceSecret,
              ...(init.body !== undefined
                ? { "content-type": "application/json" }
                : {}),
            },
            ...(init.body !== undefined ? { body: init.body } : {}),
            signal: AbortSignal.timeout(12_000),
          },
        );
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          const value = isRecord(body) ? body : {};
          const error = new SeltraBackendError(
            response.status,
            typeof value.code === "string" ? value.code : "BACKEND_REJECTED",
            typeof value.message === "string"
              ? value.message
              : "Backend rejected the request.",
            Number.isSafeInteger(value.latestVersion) ? { latestVersion: value.latestVersion as number } : {},
          );
          if (response.status < 500 && response.status !== 408 && response.status !== 429)
            throw error;
          lastError = error;
        } else {
          return body as T;
        }
      } catch (error) {
        if (
          error instanceof SeltraBackendError &&
          error.status < 500 &&
          error.status !== 408 &&
          error.status !== 429
        ) {
          throw error;
        }
        lastError = error;
      }
      if (attempt + 1 < MAX_BACKEND_ATTEMPTS)
        await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
    }
    if (lastError instanceof SeltraBackendError) throw lastError;
    throw new SeltraBackendError(
      503,
      "BACKEND_UNAVAILABLE",
      "Seltra Backend could not be reached.",
    );
  }
}
