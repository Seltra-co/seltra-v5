import { createSign } from "node:crypto";

export type GithubAppOptions = {
  org: string;
  appId: string;
  installationId: string;
  privateKeyPem: string;
  repoPrefix: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

export type GithubRepository = {
  id: string;
  name: string;
  fullName: string;
  visibility: "public" | "private";
  defaultBranch: string;
};

export class GithubError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    // Never include response bodies: they can echo request details.
    super(`GitHub request failed (${code}, status ${status}).`);
  }
}

const API = "https://api.github.com";
const REPO_NAME = /^[A-Za-z0-9_.-]{1,100}$/;

const b64url = (value: Buffer | string): string =>
  Buffer.from(value).toString("base64url");

/**
 * Env files carry the key in three shapes: a real PEM, a PEM with literal "\n" escapes, or the whole
 * PEM base64-encoded on one line. All three become a PEM.
 */
export function normalizePrivateKey(value: string): string {
  const trimmed = value.trim().replace(/^["']|["']$/g, "");
  if (trimmed.includes("-----BEGIN")) return trimmed.replace(/\\n/g, "\n");
  const decoded = Buffer.from(trimmed, "base64").toString("utf8");
  return decoded.includes("-----BEGIN") ? decoded : trimmed;
}

/**
 * The only place that talks to the GitHub App. Tokens are short lived and never leave this process
 * except as the single-repository token handed to one sandbox command, which is revoked right after.
 */
export class GithubApp {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly options: GithubAppOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  static fromEnv(env: NodeJS.ProcessEnv): GithubApp | { missing: string[] } {
    const required = [
      "GITHUB_ORG",
      "GITHUB_APP_ID",
      "GITHUB_INSTALLATION_ID",
      "GITHUB_APP_PRIVATE_KEY",
    ];
    const missing = required.filter((name) => !env[name]?.trim());
    if (missing.length) return { missing };
    return new GithubApp({
      org: env.GITHUB_ORG!.trim(),
      appId: env.GITHUB_APP_ID!.trim(),
      installationId: env.GITHUB_INSTALLATION_ID!.trim(),
      privateKeyPem: normalizePrivateKey(env.GITHUB_APP_PRIVATE_KEY!),
      repoPrefix: (env.GITHUB_REPO_PREFIX ?? "seltra-").trim(),
    });
  }

  get org(): string {
    return this.options.org;
  }

  /** Stable repository name for one app in one workspace. */
  repoName(workspaceKey: string, coreAppId: number): string {
    const name = `${this.options.repoPrefix}${workspaceKey.toLowerCase()}-app${coreAppId}`;
    if (!REPO_NAME.test(name))
      throw new GithubError("GITHUB_REPOSITORY_NAME_INVALID", 400);
    return name;
  }

  private appJwt(): string {
    const issuedAt = Math.floor(this.now() / 1000) - 30;
    const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(
      JSON.stringify({
        iat: issuedAt,
        exp: issuedAt + 8 * 60,
        iss: this.options.appId,
      }),
    )}`;
    const signature = createSign("RSA-SHA256")
      .update(unsigned)
      .sign(this.options.privateKeyPem);
    return `${unsigned}.${b64url(signature)}`;
  }

  private headers(token: string): HeadersInit {
    return {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
    };
  }

  /**
   * An installation token. With `repoName` it is limited to that one repository and to contents
   * write access, which is what a push needs (or contents read only, for a build that just clones); without it,
   * it carries the app's full permissions (used only inside this process to create the repository).
   */
  async installationToken(repoName?: string, access: "write" | "read" = "write"): Promise<string> {
    if (repoName !== undefined && !REPO_NAME.test(repoName))
      throw new GithubError("GITHUB_REPOSITORY_NAME_INVALID", 400);
    const response = await this.fetchImpl(
      `${API}/app/installations/${encodeURIComponent(this.options.installationId)}/access_tokens`,
      {
        method: "POST",
        headers: this.headers(this.appJwt()),
        body: repoName
          ? JSON.stringify({
              repositories: [repoName],
              permissions: { contents: access, metadata: "read" },
            })
          : undefined,
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) throw new GithubError("GITHUB_TOKEN_FAILED", response.status);
    const payload = (await response.json().catch(() => ({}))) as { token?: unknown };
    if (typeof payload.token !== "string" || !payload.token)
      throw new GithubError("GITHUB_TOKEN_FAILED", 502);
    return payload.token;
  }

  /** Best effort: a failed revoke never fails a save, the token expires on its own within the hour. */
  async revoke(token: string): Promise<void> {
    try {
      await this.fetchImpl(`${API}/installation/token`, {
        method: "DELETE",
        headers: this.headers(token),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      /* expires on its own */
    }
  }

  /** Finds or creates the private repository for an app. A public repository is never accepted. */
  async ensureRepo(name: string): Promise<GithubRepository> {
    if (!REPO_NAME.test(name))
      throw new GithubError("GITHUB_REPOSITORY_NAME_INVALID", 400);
    const token = await this.installationToken();
    try {
      const org = encodeURIComponent(this.options.org);
      const url = `${API}/repos/${org}/${encodeURIComponent(name)}`;
      let response = await this.fetchImpl(url, {
        headers: this.headers(token),
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 404) {
        response = await this.fetchImpl(`${API}/orgs/${org}/repos`, {
          method: "POST",
          headers: this.headers(token),
          body: JSON.stringify({ name, private: true, auto_init: false }),
          signal: AbortSignal.timeout(15_000),
        });
        if (response.status === 422) {
          // Created by a concurrent save: read it back.
          response = await this.fetchImpl(url, {
            headers: this.headers(token),
            signal: AbortSignal.timeout(15_000),
          });
        }
      }
      if (!response.ok)
        throw new GithubError("GITHUB_REPOSITORY_FAILED", response.status);
      const repo = (await response.json().catch(() => ({}))) as {
        id?: unknown;
        name?: unknown;
        full_name?: unknown;
        private?: unknown;
        default_branch?: unknown;
      };
      if (
        (typeof repo.id !== "number" && typeof repo.id !== "string") ||
        typeof repo.full_name !== "string"
      )
        throw new GithubError("GITHUB_REPOSITORY_FAILED", 502);
      if (repo.private !== true)
        // Application source must stay private; refuse rather than silently change a repository.
        throw new GithubError("GITHUB_REPOSITORY_NOT_PRIVATE", 409);
      return {
        id: String(repo.id),
        name: typeof repo.name === "string" ? repo.name : name,
        fullName: repo.full_name,
        visibility: "private",
        defaultBranch:
          typeof repo.default_branch === "string" && repo.default_branch
            ? repo.default_branch
            : "main",
      };
    } finally {
      await this.revoke(token);
    }
  }
}
