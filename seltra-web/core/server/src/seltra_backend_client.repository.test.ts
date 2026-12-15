import { describe, expect, it } from "vitest";
import { SeltraBackendClient } from "./seltra_backend_client.js";

const INFO = { name: "Shop", coreAppId: 1, githubRepoFullName: null, githubDefaultBranch: "main", lastPushedSha: null };

function client(respond: (body: Record<string, unknown>) => Response) {
  const bodies: Array<Record<string, unknown>> = [];
  const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    bodies.push(body);
    return respond(body);
  }) as typeof fetch;
  const api = new SeltraBackendClient({ tokenSecret: "t".repeat(32), serviceSecret: "s".repeat(32), internalUrl: "http://backend.test", fetchImpl });
  return { api, bodies };
}

const lookup = { userId: "u1", workspaceKey: "abcdefabcdef", coreAppId: 1 };

describe("repositoryInfo during a deploy", () => {
  it("asks again without `register` when an older Backend refuses the field", async () => {
    const { api, bodies } = client((body) =>
      "register" in body
        ? new Response(JSON.stringify({ message: ["property register should not exist"] }), { status: 400 })
        : new Response(JSON.stringify(INFO), { status: 200 }),
    );
    await expect(api.repositoryInfo({ ...lookup, register: { name: "Shop" } })).resolves.toMatchObject({ name: "Shop" });
    expect(bodies).toEqual([{ ...lookup, register: { name: "Shop" } }, lookup]);
  });

  it("does not repeat a plain lookup that the Backend refused", async () => {
    const { api, bodies } = client(() => new Response(JSON.stringify({ message: "bad" }), { status: 400 }));
    await expect(api.repositoryInfo(lookup)).rejects.toMatchObject({ status: 400 });
    expect(bodies).toHaveLength(1);
  });

  it("does not retry without `register` for other errors", async () => {
    const { api, bodies } = client(() => new Response(JSON.stringify({ message: "nope" }), { status: 404 }));
    await expect(api.repositoryInfo({ ...lookup, register: { name: "Shop" } })).rejects.toMatchObject({ status: 404 });
    expect(bodies).toHaveLength(1);
  });
});
