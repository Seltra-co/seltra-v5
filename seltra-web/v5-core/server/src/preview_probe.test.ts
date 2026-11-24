import { describe, expect, it, vi } from "vitest";
import { probeRegisteredPreview, probeRemotePreview } from "./preview_probe.js";

const runtime = { baseUrl: "http://127.0.0.1:8081/", rpcSecret: "test-secret" };

function response(
  status: number,
  body: unknown = {},
): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("registered preview probe", () => {
  it("reports a registered app that serves HTTP 200 as ready", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        response(200, { appId: 7, host: "127.0.0.1", port: 4173 }),
      )
      .mockResolvedValueOnce(response(200));
    vi.stubGlobal("fetch", fetchMock);

    await expect(probeRegisteredPreview(runtime, 7, 8080)).resolves.toEqual({
      ready: true,
      status: 200,
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://127.0.0.1:8081/internal/preview-target/7",
      expect.objectContaining({
        headers: { authorization: "Bearer test-secret" },
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://127.0.0.1:4173/",
      expect.objectContaining({ redirect: "manual" }),
    );
  });

  it("returns a distinct not-ready result when Core has not registered the app", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(404)));

    await expect(probeRegisteredPreview(runtime, 7, 8080)).resolves.toEqual({
      ready: false,
      status: 404,
    });
  });

  it("reports an unreachable registered preview as not ready", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          response(200, { appId: 7, host: "127.0.0.1", port: 4173 }),
        )
        .mockRejectedValueOnce(new TypeError("connection refused")),
    );

    await expect(probeRegisteredPreview(runtime, 7, 8080)).resolves.toEqual({
      ready: false,
      status: 0,
    });
  });

  it("sends the proxy's preview hostname as Host (proxy answers 421 otherwise)", async () => {
    // Regression for Step 2 run 10: the app proxy only serves
    // Host: app-<id>.localhost; probing 127.0.0.1 without it never got ready.
    const { createServer } = await import("node:http");
    const proxy = createServer((req, res) => {
      res.statusCode = req.headers.host === `app-7.localhost:${port}` ? 200 : 421;
      res.end();
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const port = (proxy.address() as { port: number }).port;
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValueOnce(
          response(200, { appId: 7, host: "127.0.0.1", port, hostname: "app-7.localhost" }),
        ),
      );
      await expect(probeRegisteredPreview(runtime, 7, 8080)).resolves.toEqual({
        ready: true,
        status: 200,
      });
    } finally {
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
    }
  });

  it("reports a misdirected (421) hosted preview as not ready", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        response(200, { appId: 7, host: "127.0.0.1", port: 4173, hostname: "app-7.localhost" }),
      ),
    );
    const requestPreview = vi.fn().mockResolvedValue(421);
    await expect(probeRegisteredPreview(runtime, 7, 8080, 3_000, requestPreview)).resolves.toEqual({
      ready: false,
      status: 421,
    });
    expect(requestPreview).toHaveBeenCalledWith(4173, "app-7.localhost:4173", 3_000);
  });

  it("rejects a preview hostname that is not this app's loopback host", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        response(200, { appId: 7, host: "127.0.0.1", port: 4173, hostname: "app-8.localhost" }),
      ),
    );
    await expect(probeRegisteredPreview(runtime, 7, 8080)).rejects.toMatchObject({
      code: "PREVIEW_TARGET_INVALID",
    });
  });

  it("rejects a preview target outside Core's registered loopback port", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        response(200, { appId: 7, host: "example.com", port: 4173 }),
      ),
    );

    await expect(probeRegisteredPreview(runtime, 7, 8080)).rejects.toMatchObject({
      code: "PREVIEW_TARGET_INVALID",
    });
  });
});

describe("remote preview probe", () => {
  const remote = {
    previewBaseUrl: (appId: number) => `https://gateway.example/v1/workspaces/abc/preview/${appId}`,
    signUrl: vi.fn(() => ({ "x-sandbox-signature": "sig" })),
  };

  it("asks the signed preview route, not the gateway's loopback", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html></html>", { status: 200 }));
    await expect(probeRemotePreview(remote, 3, 1_000, fetchImpl as never)).resolves.toEqual({ ready: true, status: 200 });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://gateway.example/v1/workspaces/abc/preview/3/",
      expect.objectContaining({ method: "GET", headers: { "x-sandbox-signature": "sig" } }),
    );
    expect(remote.signUrl).toHaveBeenCalledWith("GET", "https://gateway.example/v1/workspaces/abc/preview/3/");
  });

  it("is not ready while the app answers anything but 200", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 404 }));
    await expect(probeRemotePreview(remote, 3, 1_000, fetchImpl as never)).resolves.toEqual({ ready: false, status: 404 });
  });

  it("treats a timeout or network error as not ready yet", async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError("fetch failed"); });
    await expect(probeRemotePreview(remote, 3, 1_000, fetchImpl as never)).resolves.toEqual({ ready: false, status: 0 });
  });
});
