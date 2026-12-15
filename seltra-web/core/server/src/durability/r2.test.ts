import { describe, expect, it } from "vitest";
import { R2Store } from "./r2.js";

const S3 = "https://acct.r2.cloudflarestorage.com";
const API = "https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/routes/objects/routes/shop.json";

function recorder(respond: (url: string) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetcher = (async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return respond(String(input));
  }) as typeof fetch;
  return { calls, fetcher };
}

const config = (api?: { accountId: string; token: string }) => ({ endpoint: S3, accessKeyId: "AKID", secretAccessKey: "SECRET", bucket: "routes", ...(api ? { api } : {}) });

describe("R2Store writes", () => {
  it("writes through the Cloudflare API when an account token is configured", async () => {
    const { calls, fetcher } = recorder(() => new Response("{}", { status: 200 }));
    await new R2Store(config({ accountId: "acct", token: "tok" }), fetcher).put("routes/shop.json", Buffer.from("{}"), "application/json");
    expect(calls.map((call) => call.url)).toEqual([API]);
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect((calls[0].init.headers as Record<string, string>)["content-type"]).toBe("application/json");
  });

  it("falls back to the S3 endpoint when the API refuses", async () => {
    const { calls, fetcher } = recorder((url) => new Response(null, { status: url.startsWith(API) ? 403 : 200 }));
    await new R2Store(config({ accountId: "acct", token: "tok" }), fetcher).put("routes/shop.json", Buffer.from("{}"), "application/json");
    expect(calls.map((call) => call.url)).toEqual([API, `${S3}/routes/routes/shop.json`]);
  });

  it("falls back to the S3 endpoint when the API cannot be reached", async () => {
    const { calls, fetcher } = recorder((url) => { if (url.startsWith(API)) throw new Error("offline"); return new Response(null, { status: 200 }); });
    await new R2Store(config({ accountId: "acct", token: "tok" }), fetcher).put("routes/shop.json", Buffer.from("{}"));
    expect(calls.map((call) => call.url)).toEqual([API, `${S3}/routes/routes/shop.json`]);
  });

  it("uses only the S3 endpoint without an account token", async () => {
    const { calls, fetcher } = recorder(() => new Response(null, { status: 200 }));
    await new R2Store(config(), fetcher).put("routes/shop.json", Buffer.from("{}"));
    expect(calls.map((call) => call.url)).toEqual([`${S3}/routes/routes/shop.json`]);
  });

  it("still fails when both routes refuse", async () => {
    const { fetcher } = recorder(() => new Response(null, { status: 500 }));
    await expect(new R2Store(config({ accountId: "acct", token: "tok" }), fetcher).put("routes/shop.json", Buffer.from("{}"))).rejects.toThrow(/status 500/);
  });

  it("reads the API token from the environment", () => {
    const store = R2Store.fromEnv({ R2_ACCOUNT_ID: "acct", R2_ACCESS_KEY_ID: "a", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET_NAME: "routes", R2_TOKEN: "tok" } as NodeJS.ProcessEnv) as R2Store;
    expect((store as unknown as { config: { api?: unknown } }).config.api).toEqual({ accountId: "acct", token: "tok" });
  });
});
