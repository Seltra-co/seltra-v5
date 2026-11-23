import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { request as httpRequest } from "node:http";
import { ipcMain, resetForTesting } from "./electron-shim";
import {
  createRpcServer,
  formatWebSocketFrameLog,
  isAllowedMachineChannel,
  rewritePreviewUrls,
} from "./rpc_server";
import {
  CHANNEL_POLICY,
  getChannelPolicy,
  isWebChannelAllowed,
} from "./channel_policy";
import {
  VALID_INVOKE_CHANNELS,
  VALID_SEND_CHANNELS,
} from "../ipc/preload/channels";

function post(url: string, headers: Record<string, string>, body: string) {
  return new Promise<{ status: number; json: unknown }>((resolve, reject) => {
    const request = httpRequest(
      url,
      { method: "POST", headers },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        response.on("end", () => {
          try {
            resolve({
              status: response.statusCode ?? 0,
              json: JSON.parse(Buffer.concat(chunks).toString("utf8")),
            });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    request.on("error", reject);
    request.end(body);
  });
}

describe("web RPC server", () => {
  it("allows only renderer-used local distributed machine channels", () => {
    for (const channel of [
      "distributed-machine:subscribe",
      "distributed-machine:dispatch",
      "distributed-machine:unsubscribe",
    ]) {
      expect(
        isAllowedMachineChannel(channel, [{ machineId: "chat_stream" }]),
      ).toBe(true);
      expect(isAllowedMachineChannel(channel, [{ machineId: "app_run" }])).toBe(
        true,
      );
      expect(
        isAllowedMachineChannel(channel, [{ machineId: "image_generation" }]),
      ).toBe(true);
      expect(
        isAllowedMachineChannel(channel, [{ machineId: "version_preview" }]),
      ).toBe(true);
      expect(
        isAllowedMachineChannel(channel, [{ machineId: "plan_handoff" }]),
      ).toBe(true);
      expect(
        isAllowedMachineChannel(channel, [{ machineId: "github_ops" }]),
      ).toBe(false);
      expect(
        isAllowedMachineChannel(channel, [{ machineId: "remote_test" }]),
      ).toBe(false);
    }
  });

  it("permits preview-interest cleanup while keeping other release operations disabled", () => {
    expect(isWebChannelAllowed("version-preview:release-window-interest")).toBe(
      true,
    );
    expect(isWebChannelAllowed("version:release-to-message")).toBe(false);
    expect(isWebChannelAllowed("recording:stop")).toBe(false);
  });

  it("rewrites only localhost preview fields at the gateway boundary", () => {
    expect(
      rewritePreviewUrls(
        {
          app: { appId: 42, proxyUrl: "http://localhost:42101/" },
          cloudPreviewUrl: "http://localhost:42102/",
          callback: "http://localhost:1455/auth/callback",
        },
        "workspace-123",
        "localhost",
        "http",
        "8080",
      ),
    ).toEqual({
      app: { appId: 42, proxyUrl: "http://app-42.localhost:8080/" },
      cloudPreviewUrl: "http://localhost:42102/",
      callback: "http://localhost:1455/auth/callback",
    });
  });
  it("gives every preview URL in an engine payload the same per-app origin", () => {
    const payload = rewritePreviewUrls(
      {
        appId: 77,
        appInfo: { appId: 77, proxyUrl: "http://localhost:42177/" },
        previewUrl: "http://app-77.localhost:32177/",
        unrelatedUrl: "http://localhost:1455/auth/callback",
      },
      "workspace-abc",
      "localhost",
      "http",
      "8080",
    );
    const urls = [payload.appInfo.proxyUrl, payload.previewUrl].map(
      (url) => new URL(url),
    );
    expect(new Set(urls.map((url) => url.origin))).toEqual(
      new Set(["http://app-77.localhost:8080"]),
    );
    expect(payload.unrelatedUrl).toBe("http://localhost:1455/auth/callback");
  });
  afterEach(() => resetForTesting());

  it("classifies every preload invoke and send channel", () => {
    expect(CHANNEL_POLICY.length).toBeGreaterThan(0);
    for (const channel of [...VALID_INVOKE_CHANNELS, ...VALID_SEND_CHANNELS]) {
      expect(getChannelPolicy(channel), channel).toBeDefined();
    }
    expect(getChannelPolicy("get-language-models")?.class).toBe("PORT");
    expect(getChannelPolicy("does-release-note-exist")?.class).toBe("DISABLE");
    expect(getChannelPolicy("unknown:channel")).toBeUndefined();
  });

  it("authenticates RPC and routes events to the connected session only", async () => {
    ipcMain.handle("get-app", (event, input) => {
      event.sender.send("chat:response:chunk", { text: "hi" });
      return { id: 1, inputWasUndefined: input === undefined };
    });
    const rpc = createRpcServer({ secret: "test-secret", port: 0 });
    await new Promise<void>((resolve) => rpc.server.once("listening", resolve));
    const address = rpc.address();
    if (!address || typeof address === "string")
      throw new Error("No TCP address");
    const base = `http://127.0.0.1:${address.port}`;
    const auth = { authorization: "Bearer test-secret" };
    const events = new WebSocket(`ws://127.0.0.1:${address.port}/events`, {
      headers: auth,
    });
    const frames: Array<{ channel: string; payload: unknown }> = [];
    events.on("message", (raw) => frames.push(JSON.parse(raw.toString())));
    await new Promise<void>((resolve) => events.once("open", resolve));
    await vi.waitFor(() => expect(frames[0]?.channel).toBe("web:session"));
    const sessionId = (frames[0].payload as { id: string }).id;
    const response = await post(
      `${base}/rpc/get-app`,
      {
        ...auth,
        "content-type": "application/json",
        "x-runtime-session": sessionId,
      },
      JSON.stringify({ args: [1] }),
    );
    expect(response.json).toEqual({
      ok: true,
      result: { id: 1, inputWasUndefined: false },
    });
    const undefinedInput = await post(
      `${base}/rpc/get-app`,
      {
        ...auth,
        "content-type": "application/json",
        "x-runtime-session": sessionId,
      },
      JSON.stringify({ args: [null], undefinedArgs: [0] }),
    );
    expect(undefinedInput.json).toEqual({
      ok: true,
      result: { id: 1, inputWasUndefined: true },
    });
    await vi.waitFor(() =>
      expect(
        frames.some((frame) => frame.channel === "chat:response:chunk"),
      ).toBe(true),
    );

    const unauthorized = await post(`${base}/rpc/get-app`, {}, "{}");
    expect(unauthorized.status).toBe(401);
    const disabled = await post(
      `${base}/rpc/release-notes`,
      {
        ...auth,
        "content-type": "application/json",
        "x-runtime-session": sessionId,
      },
      JSON.stringify({ args: [] }),
    );
    expect(disabled.status).toBe(403);
    events.close();
    await rpc.close();
  });

  it("accepts event query parameters on the events websocket", async () => {
    ipcMain.handle("get-app", (event) => {
      event.sender.send("chat:response:chunk", { chatId: 1, text: "hello" });
      return { id: 1 };
    });
    const rpc = createRpcServer({ secret: "trace-secret", port: 0 });
    await new Promise<void>((resolve) => rpc.server.once("listening", resolve));
    const address = rpc.address();
    if (!address || typeof address === "string")
      throw new Error("No TCP address");

    const base = `http://127.0.0.1:${address.port}`;
    const auth = { authorization: "Bearer trace-secret" };
    const events = new WebSocket(
      `ws://127.0.0.1:${address.port}/events?ticket=fixture&runId=trace-123`,
      { headers: auth },
    );
    const frames: Array<{ channel: string; payload: unknown }> = [];
    events.on("message", (raw) => frames.push(JSON.parse(raw.toString())));

    try {
      await new Promise<void>((resolve) => events.once("open", resolve));
      await vi.waitFor(() => expect(frames[0]?.channel).toBe("web:session"));
      const sessionId = (frames[0].payload as { id: string }).id;
      await post(
        `${base}/rpc/get-app`,
        {
          ...auth,
          "content-type": "application/json",
          "x-runtime-session": sessionId,
        },
        JSON.stringify({ args: [1] }),
      );
      await vi.waitFor(() =>
        expect(
          frames.some((frame) => frame.channel === "chat:response:chunk"),
        ).toBe(true),
      );
    } finally {
      events.close();
      await rpc.close();
    }
  });

  it("formats bounded trace-correlated frame log records", () => {
    const serialized = JSON.stringify({
      channel: "chat:response:chunk",
      payload: "x".repeat(250),
    });
    const record = JSON.parse(
      formatWebSocketFrameLog(
        "trace-123",
        "chat:response:chunk",
        serialized,
        "2026-01-01T00:00:00.000Z",
      ),
    );

    expect(record).toEqual({
      event: "websocket_frame_sent",
      traceId: "trace-123",
      channel: "chat:response:chunk",
      bytes: Buffer.byteLength(serialized),
      timestamp: "2026-01-01T00:00:00.000Z",
      preview: serialized.slice(0, 200),
    });
  });

  it("lets only the isolated web runtime listen on all interfaces (Cloudflare Sandbox)", async () => {
    const original = process.env.DYAD_WEB_RUNTIME;
    try {
      delete process.env.DYAD_WEB_RUNTIME;
      expect(() => createRpcServer({ secret: "s", host: "0.0.0.0" })).toThrow(/loopback/);
      process.env.DYAD_WEB_RUNTIME = "1";
      // Any other non-loopback address stays forbidden, even for the web runtime.
      expect(() => createRpcServer({ secret: "s", host: "10.1.2.3" })).toThrow(/loopback/);
      const rpc = createRpcServer({ secret: "s", host: "0.0.0.0", port: 0 });
      await new Promise<void>((resolve) => rpc.server.once("listening", resolve));
      await rpc.close();
    } finally {
      if (original === undefined) delete process.env.DYAD_WEB_RUNTIME;
      else process.env.DYAD_WEB_RUNTIME = original;
    }
  });

  it("stops waiting at the channel timeout and binds only to loopback", async () => {
    ipcMain.handle("get-app", () => new Promise(() => undefined));
    expect(() =>
      createRpcServer({ secret: "secret", host: "0.0.0.0" }),
    ).toThrow(/loopback/);
    const rpc = createRpcServer({
      secret: "secret",
      port: 0,
      defaultTimeoutMs: 10,
    });
    await new Promise<void>((resolve) => rpc.server.once("listening", resolve));
    const address = rpc.address();
    if (!address || typeof address === "string")
      throw new Error("No TCP address");
    let sessionId = "";
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}/events`, {
      headers: { authorization: "Bearer secret" },
    });
    socket.on("message", (raw) => {
      const frame = JSON.parse(raw.toString());
      if (frame.channel === "web:session") sessionId = frame.payload.id;
    });
    await new Promise<void>((resolve) => socket.once("open", resolve));
    await vi.waitFor(() => expect(sessionId).not.toBe(""));
    const response = await post(
      `http://127.0.0.1:${address.port}/rpc/get-app`,
      {
        authorization: "Bearer secret",
        "content-type": "application/json",
        "x-runtime-session": sessionId,
      },
      JSON.stringify({ args: [1] }),
    );
    expect(response.status).toBe(504);
    expect(response.json).toMatchObject({
      ok: false,
      error: { code: "TIMEOUT" },
    });
    socket.close();
    await rpc.close();
  });

  describe("session resume (sandbox mode)", () => {
    type Frame = { channel: string; payload: unknown; seq?: number };
    const CHAT_DISPATCH = {
      args: [{ machineId: "chat_stream", encodedKey: { chatId: 7 } }],
    };

    async function start(options: {
      sessionGraceMs: number;
      maxDetachedMs?: number;
    }) {
      let sender: { send: (channel: string, payload: unknown) => void } | undefined;
      const cancelled: number[] = [];
      ipcMain.handle("distributed-machine:dispatch", (event) => {
        sender = event.sender;
        return { ok: true };
      });
      ipcMain.handle("chat:cancel", (_event, chatId) => {
        cancelled.push(chatId as number);
      });
      ipcMain.handle("get-app", () => ({ id: 1 }));
      const rpc = createRpcServer({ secret: "resume-secret", port: 0, ...options });
      await new Promise<void>((resolve) => rpc.server.once("listening", resolve));
      const address = rpc.address();
      if (!address || typeof address === "string") throw new Error("No TCP address");
      const auth = { authorization: "Bearer resume-secret" };
      const base = `http://127.0.0.1:${address.port}`;
      const connect = async (query = "") => {
        const socket = new WebSocket(
          `ws://127.0.0.1:${address.port}/events${query}`,
          { headers: auth },
        );
        const frames: Frame[] = [];
        socket.on("message", (raw) => frames.push(JSON.parse(raw.toString())));
        await new Promise<void>((resolve) => socket.once("open", resolve));
        await vi.waitFor(() => expect(frames[0]?.channel).toBe("web:session"));
        return { socket, frames, id: (frames[0].payload as { id: string }).id };
      };
      const rpcCall = (channel: string, sessionId: string, body: unknown) =>
        post(
          `${base}/rpc/${channel}`,
          { ...auth, "content-type": "application/json", "x-runtime-session": sessionId },
          JSON.stringify(body),
        );
      return {
        rpc,
        cancelled,
        connect,
        rpcCall,
        sender: () => {
          if (!sender) throw new Error("no chat dispatched yet");
          return sender;
        },
      };
    }

    it("keeps a running chat when the socket drops and replays only the missed frames on resume", async () => {
      const t = await start({ sessionGraceMs: 5_000 });
      const first = await t.connect();
      await t.rpcCall("distributed-machine:dispatch", first.id, CHAT_DISPATCH);
      t.sender().send("chat:response:chunk", { chatId: 7, text: "one" });
      await vi.waitFor(() =>
        expect(first.frames.some((f) => f.channel === "chat:response:chunk")).toBe(true),
      );
      const delivered = first.frames.find((f) => f.channel === "chat:response:chunk")!;
      expect(typeof delivered.seq).toBe("number");

      first.socket.terminate();
      await new Promise((resolve) => setTimeout(resolve, 100));
      t.sender().send("chat:response:chunk", { chatId: 7, text: "while-detached" });
      expect(t.cancelled).toEqual([]);

      const second = await t.connect(`?resume=${first.id}&after=${delivered.seq}`);
      expect(second.id).toBe(first.id);
      await vi.waitFor(() =>
        expect(
          second.frames.some(
            (f) =>
              f.channel === "chat:response:chunk" &&
              (f.payload as { text?: string }).text === "while-detached",
          ),
        ).toBe(true),
      );
      expect(
        second.frames.some((f) => (f.payload as { text?: string })?.text === "one"),
      ).toBe(false);

      // The old session id still works for RPCs, so nothing sent during the gap is rejected.
      const rpcAfterResume = await t.rpcCall("get-app", first.id, { args: [1] });
      expect(rpcAfterResume.json).toEqual({ ok: true, result: { id: 1 } });

      t.sender().send("chat:response:end", { chatId: 7 });
      await vi.waitFor(() =>
        expect(second.frames.some((f) => f.channel === "chat:response:end")).toBe(true),
      );
      expect(t.cancelled).toEqual([]);

      // With no running chat left, a closed socket ends the session at once.
      second.socket.close();
      await vi.waitFor(async () => {
        const gone = await t.rpcCall("get-app", first.id, { args: [1] });
        expect(gone.status).toBe(400);
      });
      await t.rpc.close();
    });

    it("lets a resume take the session over from a socket the runtime still thinks is open", async () => {
      const t = await start({ sessionGraceMs: 5_000 });
      const first = await t.connect();
      await t.rpcCall("distributed-machine:dispatch", first.id, CHAT_DISPATCH);
      const second = await t.connect(`?resume=${first.id}&after=0`);
      expect(second.id).toBe(first.id);
      await vi.waitFor(() => expect(first.socket.readyState).toBe(WebSocket.CLOSED));
      expect(t.cancelled).toEqual([]);
      t.sender().send("chat:response:chunk", { chatId: 7, text: "live" });
      await vi.waitFor(() =>
        expect(second.frames.some((f) => f.channel === "chat:response:chunk")).toBe(true),
      );
      second.socket.close();
      await t.rpc.close();
    });

    it("cancels the chat only after nobody returns within the grace window", async () => {
      const t = await start({ sessionGraceMs: 60, maxDetachedMs: 120 });
      const first = await t.connect();
      await t.rpcCall("distributed-machine:dispatch", first.id, CHAT_DISPATCH);
      first.socket.terminate();
      await vi.waitFor(() => expect(t.cancelled).toEqual([7]), { timeout: 3_000 });
      const gone = await t.rpcCall("get-app", first.id, { args: [1] });
      expect(gone.status).toBe(400);
      await t.rpc.close();
    });

    it("keeps the original behaviour when the grace window is 0", async () => {
      const t = await start({ sessionGraceMs: 0 });
      const first = await t.connect();
      await t.rpcCall("distributed-machine:dispatch", first.id, CHAT_DISPATCH);
      first.socket.terminate();
      await vi.waitFor(() => expect(t.cancelled).toEqual([7]));
      expect(first.frames.every((f) => f.seq === undefined)).toBe(true);
      await t.rpc.close();
    });
  });

});
