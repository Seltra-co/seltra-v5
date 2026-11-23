import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GithubApp, GithubError, normalizePrivateKey } from "./github_app.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

function app(fetchImpl: typeof fetch, now = () => 1_700_000_000_000) {
  return new GithubApp({
    org: "acme",
    appId: "12345",
    installationId: "777",
    privateKeyPem: privateKey,
    repoPrefix: "seltra-",
    fetchImpl,
    now,
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("GithubApp", () => {
  it("signs a valid RS256 app JWT and scopes the push token to one repository", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return json({ token: "ghs_scoped" }, 201);
    }) as unknown as typeof fetch;
    const token = await app(fetchImpl).installationToken("seltra-abc-app1");
    expect(token).toBe("ghs_scoped");
    expect(calls[0].url).toBe("https://api.github.com/app/installations/777/access_tokens");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      repositories: ["seltra-abc-app1"],
      permissions: { contents: "write", metadata: "read" },
    });
    const bearer = String((calls[0].init.headers as Record<string, string>).authorization);
    const [header, payload, signature] = bearer.replace("Bearer ", "").split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toMatchObject({ alg: "RS256" });
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(claims.iss).toBe("12345");
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    const verifier = createVerify("RSA-SHA256").update(`${header}.${payload}`);
    expect(verifier.verify(createPublicKey(publicKey), Buffer.from(signature, "base64url"))).toBe(true);
  });

  it("builds stable, valid repository names and rejects bad ones", () => {
    const a = app(vi.fn() as unknown as typeof fetch);
    expect(a.repoName("0123456789AB", 1)).toBe("seltra-0123456789ab-app1");
    expect(() => a.repoName("../x", 1)).toThrow(GithubError);
  });

  it("refuses a token request for a malformed repository name", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    await expect(app(fetchImpl).installationToken("a/b")).rejects.toMatchObject({
      code: "GITHUB_REPOSITORY_NAME_INVALID",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not leak response bodies in errors", async () => {
    const fetchImpl = vi.fn(async () => json({ message: "secret detail" }, 401)) as unknown as typeof fetch;
    const error = await app(fetchImpl).installationToken().catch((e: Error) => e);
    expect(error).toBeInstanceOf(GithubError);
    expect((error as Error).message).not.toContain("secret detail");
  });

  it("revokes a token without ever throwing", async () => {
    const calls: string[] = [];
    const ok = vi.fn(async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url}`);
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    await app(ok).revoke("ghs_x");
    expect(calls).toEqual(["DELETE https://api.github.com/installation/token"]);
    const boom = vi.fn(async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    await expect(app(boom).revoke("ghs_x")).resolves.toBeUndefined();
  });

  describe("ensureRepo", () => {
    const repo = (over: Record<string, unknown> = {}) => ({
      id: 42,
      name: "seltra-abc-app1",
      full_name: "acme/seltra-abc-app1",
      private: true,
      default_branch: "main",
      ...over,
    });

    it("returns an existing private repository and revokes its token", async () => {
      const seen: string[] = [];
      const fetchImpl = vi.fn(async (url: string, init: RequestInit = {}) => {
        seen.push(`${init.method ?? "GET"} ${url}`);
        if (url.endsWith("/access_tokens")) return json({ token: "ghs_all" }, 201);
        if (url.endsWith("/installation/token")) return new Response(null, { status: 204 });
        return json(repo());
      }) as unknown as typeof fetch;
      const result = await app(fetchImpl).ensureRepo("seltra-abc-app1");
      expect(result).toMatchObject({ id: "42", fullName: "acme/seltra-abc-app1", visibility: "private" });
      expect(seen.at(-1)).toBe("DELETE https://api.github.com/installation/token");
    });

    it("creates a missing repository as private", async () => {
      let created: unknown;
      const fetchImpl = vi.fn(async (url: string, init: RequestInit = {}) => {
        if (url.endsWith("/access_tokens")) return json({ token: "ghs_all" }, 201);
        if (url.endsWith("/installation/token")) return new Response(null, { status: 204 });
        if (init.method === "POST") {
          created = JSON.parse(init.body as string);
          return json(repo(), 201);
        }
        return json({}, 404);
      }) as unknown as typeof fetch;
      await app(fetchImpl).ensureRepo("seltra-abc-app1");
      expect(created).toEqual({ name: "seltra-abc-app1", private: true, auto_init: false });
    });

    it("reads the repository back when a concurrent save created it (422)", async () => {
      let reads = 0;
      const fetchImpl = vi.fn(async (url: string, init: RequestInit = {}) => {
        if (url.endsWith("/access_tokens")) return json({ token: "ghs_all" }, 201);
        if (url.endsWith("/installation/token")) return new Response(null, { status: 204 });
        if (init.method === "POST") return json({}, 422);
        reads += 1;
        return reads === 1 ? json({}, 404) : json(repo());
      }) as unknown as typeof fetch;
      expect((await app(fetchImpl).ensureRepo("seltra-abc-app1")).fullName).toBe("acme/seltra-abc-app1");
    });

    it("refuses a repository that is not private instead of changing it", async () => {
      const fetchImpl = vi.fn(async (url: string) => {
        if (url.endsWith("/access_tokens")) return json({ token: "ghs_all" }, 201);
        if (url.endsWith("/installation/token")) return new Response(null, { status: 204 });
        return json(repo({ private: false }));
      }) as unknown as typeof fetch;
      await expect(app(fetchImpl).ensureRepo("seltra-abc-app1")).rejects.toMatchObject({
        code: "GITHUB_REPOSITORY_NOT_PRIVATE",
      });
    });
  });

  it("reports missing configuration by name only", () => {
    const result = GithubApp.fromEnv({ GITHUB_ORG: "acme" } as NodeJS.ProcessEnv);
    expect("missing" in result && result.missing).toEqual([
      "GITHUB_APP_ID",
      "GITHUB_INSTALLATION_ID",
      "GITHUB_APP_PRIVATE_KEY",
    ]);
    const ok = GithubApp.fromEnv({
      GITHUB_ORG: "acme",
      GITHUB_APP_ID: "1",
      GITHUB_INSTALLATION_ID: "2",
      GITHUB_APP_PRIVATE_KEY: privateKey.replace(/\n/g, "\\n"),
    } as NodeJS.ProcessEnv);
    expect(ok instanceof GithubApp).toBe(true);
  });
});

describe("normalizePrivateKey", () => {
  const escaped = privateKey.replace(/\n/g, "\\n");
  const encoded = Buffer.from(privateKey).toString("base64");

  it("accepts a real PEM, a PEM with literal \\n escapes, and a base64-encoded PEM", () => {
    expect(normalizePrivateKey(privateKey)).toBe(privateKey.trim());
    expect(normalizePrivateKey(escaped).trim()).toBe(privateKey.trim());
    expect(normalizePrivateKey(encoded)).toBe(privateKey);
    // Quoted values (as some env loaders leave them) work too.
    expect(normalizePrivateKey(`"${encoded}"`)).toBe(privateKey);
  });

  it("produces a key Node can sign with, from every shape", async () => {
    for (const shape of [privateKey, escaped, encoded]) {
      const result = GithubApp.fromEnv({
        GITHUB_ORG: "acme",
        GITHUB_APP_ID: "1",
        GITHUB_INSTALLATION_ID: "2",
        GITHUB_APP_PRIVATE_KEY: shape,
      } as NodeJS.ProcessEnv);
      expect(result instanceof GithubApp).toBe(true);
      const fetchImpl = vi.fn(async () => json({ token: "t" }, 201)) as unknown as typeof fetch;
      const signer = new GithubApp({
        org: "acme",
        appId: "1",
        installationId: "2",
        privateKeyPem: normalizePrivateKey(shape),
        repoPrefix: "s-",
        fetchImpl,
      });
      await expect(signer.installationToken()).resolves.toBe("t");
    }
  });
});
