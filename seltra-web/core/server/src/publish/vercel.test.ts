import { describe, expect, it, vi } from "vitest";
import { INSTALL_COMMAND, VercelPublisher } from "./vercel.js";

const SHA = "a".repeat(40);

function publisherWith(responses: Array<{ match: RegExp; body: unknown }>) {
  const calls: Array<{ url: string; method: string; body?: any }> = [];
  const fetcher = vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const hit = responses.find((r) => r.match.test(url));
    return new Response(JSON.stringify(hit?.body ?? {}), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { publisher: new VercelPublisher({ vercelToken: "tok", vercelTeamId: "team" }, fetcher, async () => undefined), calls };
}

describe("VercelPublisher.createDeployment", () => {
  it("overrides the install command so a stale lockfile cannot fail the build, for every package manager", async () => {
    const { publisher, calls } = publisherWith([
      { match: /\/v6\/deployments/, body: { deployments: [] } },
      { match: /\/v13\/deployments/, body: { id: "dpl_1", url: "x.vercel.app", readyState: "QUEUED", gitSource: { sha: SHA } } },
    ]);
    await publisher.createDeployment({ project: { id: "prj_1", name: "app-1" }, repoId: "123", sourceSha: SHA, seltraDeploymentId: "d1", tenantAppId: "t1" });
    const create = calls.find((c) => c.method === "POST" && /\/v13\/deployments/.test(c.url));
    expect(create?.body.projectSettings.installCommand).toBe(INSTALL_COMMAND);
    expect(INSTALL_COMMAND).toContain("pnpm install --no-frozen-lockfile");
    expect(INSTALL_COMMAND).toContain("yarn install");
    expect(INSTALL_COMMAND).toContain("npm install");
    // Nothing secret travels in the deployment request, and it stays pinned to the saved commit.
    expect(JSON.stringify(create?.body)).not.toMatch(/token|secret|password/i);
    expect(create?.body.gitSource.sha).toBe(SHA);
  });
});
