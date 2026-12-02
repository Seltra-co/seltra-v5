import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import log from "electron-log";
import {
  VALID_INVOKE_CHANNELS,
  VALID_SEND_CHANNELS,
} from "../ipc/preload/channels";
import { isWebChannelAllowed } from "./channel_policy";
import { guardRpcPathArguments } from "./rpc_path_guard";
import { rewritePreviewUrls } from "./preview_urls";
import { runningApps } from "../ipc/utils/process_manager";
import { closeWebSession, ipcMain, type WebSession } from "./electron-shim";
import path from "node:path";
import { db } from "../db";
import { isIpcInvokeEnvelope } from "../ipc/contracts/core";

export type RpcServerOptions = {
  secret?: string;
  host?: string;
  port?: number;
  defaultTimeoutMs?: number;
  channelTimeouts?: Record<string, number>;
  /**
   * How long a session whose events socket dropped is kept alive (with its running chats and a
   * numbered in-memory event buffer) so a reconnecting socket can resume it. 0 keeps the original
   * behaviour: a closed socket cancels the session's chats. Defaults to
   * WEB_RUNTIME_SESSION_GRACE_MS, or 10 minutes inside the sandbox (RUNTIME_RPC_HOST=0.0.0.0).
   */
  sessionGraceMs?: number;
  /** Upper bound on how long a detached session with a still-running chat is kept. */
  maxDetachedMs?: number;
};

export type RunningRpcServer = {
  server: Server;
  address: () => ReturnType<Server["address"]>;
  close: () => Promise<void>;
};

type EventSessionState = {
  id: string;
  traceId: string;
  socket: WebSocket | null;
  activeChatIds: Set<number>;
  buffer: Array<{ seq: number; data: string }>;
  bufferBytes: number;
  nextSeq: number;
  detachedAt?: number;
  graceTimer?: NodeJS.Timeout;
};

const MAX_RPC_BODY_BYTES = 8 * 1024 * 1024;
const MAX_BUFFERED_FRAMES = 5_000;
const MAX_BUFFERED_BYTES = 16 * 1024 * 1024;

const abandonedInvocations = new Map<string, { channel: string; at: number }>();
const logger = log.scope("web-rpc");

export function getAbandonedRpcInvocations() {
  return [...abandonedInvocations.values()];
}

export { rewritePreviewUrls };

export function formatWebSocketFrameLog(
  traceId: string,
  channel: string,
  serialized: string,
  timestamp = new Date().toISOString(),
): string {
  return JSON.stringify({
    event: "websocket_frame_sent",
    traceId,
    channel,
    bytes: Buffer.byteLength(serialized),
    timestamp,
    preview: serialized.slice(0, 200),
  });
}

function isAllowed(channel: string): boolean {
  const known =
    (VALID_INVOKE_CHANNELS as readonly string[]).includes(channel) ||
    (VALID_SEND_CHANNELS as readonly string[]).includes(channel);
  return known && isWebChannelAllowed(channel);
}

export function isAllowedMachineChannel(
  channel: string,
  args: unknown[],
): boolean {
  if (!channel.startsWith("distributed-machine:")) return isAllowed(channel);
  if (
    ![
      "distributed-machine:subscribe",
      "distributed-machine:dispatch",
      "distributed-machine:unsubscribe",
    ].includes(channel)
  )
    return false;
  const machineId = (args[0] as { machineId?: unknown } | undefined)?.machineId;
  // These are local renderer/runtime actors for chat, app preview, image
  // generation, version preview, and plan-to-build handoff. Host-only machines
  // such as github_ops stay deny-by-default.
  return [
    "chat_stream",
    "app_run",
    "image_generation",
    "version_preview",
    "plan_handoff",
  ].includes(String(machineId));
}

function authorized(request: IncomingMessage, secret: string): boolean {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    // Stock and generated photos arrive base64-encoded (up to 2 MiB raw, ~2.7 MiB encoded); match Core's 8 MiB RPC cap.
    if (size > MAX_RPC_BODY_BYTES)
      throw Object.assign(new Error("Request body too large"), {
        code: "BODY_TOO_LARGE",
      });
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function createRpcServer(
  options: RpcServerOptions = {},
): RunningRpcServer {
  const secret = options.secret ?? process.env.RUNTIME_RPC_SECRET;
  if (!secret) throw new Error("RUNTIME_RPC_SECRET must be configured");
  const defaultTimeoutMs = options.defaultTimeoutMs ?? 120_000;
  const sockets = new Set<WebSocket>();
  const sessions = new Map<string, WebSession>();
  const chatsBySession = new Map<string, Set<number>>();
  const graceMs = Math.max(
    0,
    options.sessionGraceMs ??
      Number(
        process.env.WEB_RUNTIME_SESSION_GRACE_MS ??
          (process.env.RUNTIME_RPC_HOST === "0.0.0.0" ? 600_000 : 0),
      ),
  );
  const maxDetachedMs = options.maxDetachedMs ?? 30 * 60_000;
  const states = new Map<string, EventSessionState>();
  const server = createServer(async (request, response) => {
    if (!authorized(request, secret)) {
      sendJson(response, 401, {
        ok: false,
        error: { code: "UNAUTHORIZED", message: "Unauthorized" },
      });
      return;
    }
    // Internal, secret-authenticated routes used by the gateway to save and restore an app.
    if (request.method === "GET" && request.url === "/internal/apps") {
      try {
        const rows = await db.query.apps.findMany({
          columns: { id: true, name: true, path: true },
        });
        sendJson(response, 200, { ok: true, apps: rows });
      } catch {
        sendJson(response, 500, {
          ok: false,
          error: { code: "APPS_UNAVAILABLE", message: "Could not list apps." },
        });
      }
      return;
    }
    if (request.method === "POST" && request.url === "/internal/apps/register") {
      try {
        const body = (await readBody(request)) as {
          path?: unknown;
          name?: unknown;
        };
        const appsRoot = process.env.DYAD_APPS_DIR
          ? path.resolve(process.env.DYAD_APPS_DIR)
          : undefined;
        const folder =
          typeof body.path === "string" ? path.resolve(body.path) : undefined;
        // Only a direct child of the runtime's own apps directory can be registered.
        if (
          !appsRoot ||
          !folder ||
          path.dirname(folder) !== appsRoot ||
          typeof body.name !== "string" ||
          !body.name.trim()
        ) {
          sendJson(response, 400, {
            ok: false,
            error: { code: "INVALID_REQUEST", message: "Invalid app registration." },
          });
          return;
        }
        const raw = await ipcMain.invoke(
          "import-app",
          [{ path: folder, appName: body.name.trim(), skipCopy: true }],
          {
            session: { id: "internal-register", send: () => undefined },
            signal: new AbortController().signal,
          },
        );
        // Real handlers answer with an envelope, and report their errors inside it rather than
        // throwing, so a failure (for example a duplicate name) must be read from the envelope.
        let value: unknown = raw;
        if (isIpcInvokeEnvelope(raw)) {
          if (!raw.ok) {
            const conflict = String(raw.error.kind ?? "").toLowerCase() === "conflict";
            sendJson(response, conflict ? 409 : 500, {
              ok: false,
              error: {
                code: raw.error.code ?? (conflict ? "APP_EXISTS" : "REGISTER_FAILED"),
                message: String(raw.error.message).slice(0, 200),
              },
            });
            return;
          }
          value = raw.value;
        }
        const appId = (value as { appId?: unknown } | null)?.appId;
        if (typeof appId !== "number" || !Number.isInteger(appId)) {
          sendJson(response, 500, {
            ok: false,
            error: {
              code: "REGISTER_FAILED",
              message: "The runtime did not return an app id.",
            },
          });
          return;
        }
        sendJson(response, 200, { ok: true, appId });
      } catch (error) {
        sendJson(response, 500, {
          ok: false,
          error: {
            code: "REGISTER_FAILED",
            message: String((error as Error)?.message ?? error).slice(0, 200),
          },
        });
      }
      return;
    }
    const previewTarget = request.url?.match(
      /^\/internal\/preview-target\/(\d+)$/,
    );
    if (request.method === "GET" && previewTarget) {
      const appId = Number(previewTarget[1]);
      const appInfo = runningApps.get(appId);
      if (!appInfo?.proxyUrl) {
        sendJson(response, 404, {
          ok: false,
          error: {
            code: "PREVIEW_NOT_RUNNING",
            message: "Preview is not running.",
          },
        });
        return;
      }
      try {
        const preview = new URL(appInfo.proxyUrl);
        const localHostname =
          preview.hostname === "localhost" ||
          preview.hostname === "127.0.0.1" ||
          preview.hostname === `app-${appId}.localhost`;
        const address = server.address();
        const rpcPort =
          typeof address === "object" && address ? address.port : undefined;
        const port = Number(preview.port);
        if (
          preview.protocol !== "http:" ||
          !localHostname ||
          !Number.isInteger(port) ||
          port < 1024 ||
          port > 65535 ||
          port === rpcPort
        ) {
          sendJson(response, 403, {
            ok: false,
            error: {
              code: "PREVIEW_TARGET_FORBIDDEN",
              message: "Preview target failed runtime validation.",
            },
          });
          return;
        }
        // `hostname` is the Host the app proxy accepts (it answers 421 to
        // other hosts); the gateway probe must send it.
        sendJson(response, 200, {
          appId,
          host: "127.0.0.1",
          port,
          hostname: preview.hostname,
        });
      } catch {
        sendJson(response, 404, {
          ok: false,
          error: {
            code: "PREVIEW_NOT_RUNNING",
            message: "Preview is not running.",
          },
        });
      }
      return;
    }
    const match = request.url?.match(/^\/rpc\/([^/?#]+)$/);
    if (request.method !== "POST" || !match) {
      sendJson(response, 404, {
        ok: false,
        error: { code: "NOT_FOUND", message: "Not found" },
      });
      return;
    }
    const channel = decodeURIComponent(match[1]);
    let body: { args?: unknown; undefinedArgs?: unknown };
    try {
      body = (await readBody(request)) as { args?: unknown };
    } catch (error) {
      sendJson(response, 400, {
        ok: false,
        error: { code: "INVALID_REQUEST", message: (error as Error).message },
      });
      return;
    }
    if (
      !Array.isArray(body?.args) ||
      !isAllowedMachineChannel(channel, body.args)
    ) {
      sendJson(response, 403, {
        ok: false,
        error: {
          code: "CHANNEL_DISABLED",
          message: "This IPC channel is unavailable in the web runtime",
        },
      });
      return;
    }
    if (Array.isArray(body.undefinedArgs)) {
      for (const index of body.undefinedArgs) {
        if (Number.isInteger(index) && index >= 0 && index < body.args.length)
          body.args[index] = undefined;
      }
    }
    const sessionId = request.headers["x-runtime-session"];
    const session =
      typeof sessionId === "string" ? sessions.get(sessionId) : undefined;
    if (!session) {
      sendJson(response, 400, {
        ok: false,
        error: {
          code: "SESSION_REQUIRED",
          message: "Connect to /events and supply x-runtime-session",
        },
      });
      return;
    }
    const abort = new AbortController();
    let timedOut = false;
    let settled = false;
    let invocationId: string | undefined;
    let invocation: Promise<unknown> | undefined;
    let timeout: NodeJS.Timeout | undefined;
    const dispatchedChatId =
      channel === "distributed-machine:dispatch" &&
      (
        body.args[0] as
          | { machineId?: unknown; encodedKey?: { chatId?: unknown } }
          | undefined
      )?.machineId === "chat_stream"
        ? (body.args[0] as { encodedKey?: { chatId?: unknown } }).encodedKey
            ?.chatId
        : undefined;
    let chatCancelStarted = false;
    const cancelDispatchedChat = () => {
      if (chatCancelStarted || typeof dispatchedChatId !== "number") return;
      chatCancelStarted = true;
      void ipcMain
        .invoke("chat:cancel", [dispatchedChatId], {
          session,
          signal: new AbortController().signal,
        })
        .catch(() => undefined);
    };
    const abandon = (reason: "timeout" | "disconnect") => {
      if (settled || !invocation || !invocationId) return;
      if (!abandonedInvocations.has(invocationId)) {
        abandonedInvocations.set(invocationId, { channel, at: Date.now() });
        while (abandonedInvocations.size > 1000) {
          abandonedInvocations.delete(
            abandonedInvocations.keys().next().value!,
          );
        }
        console.warn("Abandoned RPC invocation", { channel, reason });
      }
    };
    const abortOnDisconnect = () => {
      abandon("disconnect");
      abort.abort(new Error("RPC client disconnected"));
      cancelDispatchedChat();
    };
    request.once("aborted", abortOnDisconnect);
    response.once("close", () => {
      if (!response.writableEnded) abortOnDisconnect();
    });
    try {
      try {
        await guardRpcPathArguments(channel, body.args);
      } catch (error) {
        sendJson(response, 400, {
          ok: false,
          error: { code: "INVALID_REQUEST", message: (error as Error).message },
        });
        return;
      }
      const isInvoke = (VALID_INVOKE_CHANNELS as readonly string[]).includes(
        channel,
      );
      if (typeof dispatchedChatId === "number") {
        chatsBySession.get(session.id)?.add(dispatchedChatId);
      }
      if (!isInvoke) {
        ipcMain.sendForSession(channel, body.args, session);
        sendJson(response, 200, { ok: true, result: null });
        return;
      }
      invocationId = randomUUID();
      invocation = ipcMain.invoke(channel, body.args, {
        session,
        signal: abort.signal,
      });
      void invocation.then(
        () => abandonedInvocations.delete(invocationId!),
        () => abandonedInvocations.delete(invocationId!),
      );
      const result = await Promise.race([
        invocation,
        new Promise<never>((_, reject) => {
          abort.signal.addEventListener(
            "abort",
            () => reject(abort.signal.reason),
            { once: true },
          );
        }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => {
            timedOut = true;
            abandon("timeout");
            abort.abort(new Error("RPC call timed out"));
            reject(new Error("RPC call timed out"));
          }, options.channelTimeouts?.[channel] ?? defaultTimeoutMs);
        }),
      ]);
      settled = true;
      if (!abort.signal.aborted && !response.destroyed)
        sendJson(response, 200, {
          ok: true,
          result: rewritePreviewUrls(result),
        });
    } catch (error) {
      settled = true;
      if (!response.destroyed) {
        const err = error as Error & { code?: string };
        const code = timedOut ? "TIMEOUT" : (err.code ?? "RPC_ERROR");
        const status = timedOut
          ? 504
          : code === "INVALID_REQUEST"
            ? 400
            : code === "CHANNEL_DISABLED"
              ? 403
              : code === "UNAUTHORIZED"
                ? 401
                : 500;
        sendJson(response, status, {
          ok: false,
          error: {
            code,
            message: timedOut
              ? "RPC call timed out"
              : (err.message ?? "RPC call failed"),
          },
        });
      }
    } finally {
      if (timeout) clearTimeout(timeout);
      request.off("aborted", abortOnDisconnect);
    }
  });

  const websocketServer = new WebSocketServer({ noServer: true });
  const finalizeSession = (state: EventSessionState) => {
    if (state.graceTimer) clearTimeout(state.graceTimer);
    state.graceTimer = undefined;
    const session = sessions.get(state.id);
    for (const chatId of state.activeChatIds) {
      if (!session) break;
      void ipcMain
        .invoke("chat:cancel", [chatId], {
          session,
          signal: new AbortController().signal,
        })
        .catch(() => undefined);
    }
    state.activeChatIds.clear();
    chatsBySession.delete(state.id);
    if (session) {
      closeWebSession(session);
      session.close?.();
    }
    sessions.delete(state.id);
    states.delete(state.id);
    state.buffer.length = 0;
    state.bufferBytes = 0;
  };

  const armGraceTimer = (state: EventSessionState) => {
    if (state.graceTimer) clearTimeout(state.graceTimer);
    state.graceTimer = setTimeout(() => {
      state.graceTimer = undefined;
      if (state.socket) return;
      const detachedFor = Date.now() - (state.detachedAt ?? Date.now());
      // A chat that is still running is not abandoned just because nobody is watching: let the
      // build finish (it is already paid for) up to a hard ceiling.
      if (state.activeChatIds.size > 0 && detachedFor < maxDetachedMs) {
        armGraceTimer(state);
        return;
      }
      console.info(
        JSON.stringify({
          event: "session_expired",
          sessionId: state.id,
          detachedMs: detachedFor,
          activeChats: state.activeChatIds.size,
        }),
      );
      finalizeSession(state);
    }, graceMs);
    state.graceTimer.unref?.();
  };

  const sendFrame = (
    state: EventSessionState,
    channel: string,
    payload: unknown,
  ) => {
    // The numbered buffer exists only where sessions can be resumed; host mode is unchanged.
    const seq = graceMs > 0 ? state.nextSeq++ : undefined;
    const serialized = JSON.stringify({
      channel,
      payload: rewritePreviewUrls(payload),
      ...(seq !== undefined ? { seq } : {}),
    });
    if (seq !== undefined) {
      state.buffer.push({ seq, data: serialized });
      state.bufferBytes += serialized.length;
      while (
        state.buffer.length > MAX_BUFFERED_FRAMES ||
        state.bufferBytes > MAX_BUFFERED_BYTES
      ) {
        const dropped = state.buffer.shift();
        if (!dropped) break;
        state.bufferBytes -= dropped.data.length;
      }
    }
    const socket = state.socket;
    if (!socket || socket.readyState !== socket.OPEN) return;
    if (process.env.NODE_ENV === "development") {
      logger.info(formatWebSocketFrameLog(state.traceId, channel, serialized));
    }
    socket.send(serialized);
  };

  const createSessionState = (
    id: string,
    traceId: string,
  ): EventSessionState => {
    const activeChatIds = new Set<number>();
    chatsBySession.set(id, activeChatIds);
    const state: EventSessionState = {
      id,
      traceId,
      socket: null,
      activeChatIds,
      buffer: [],
      bufferBytes: 0,
      nextSeq: 1,
    };
    states.set(id, state);
    sessions.set(id, {
      id,
      send: (channel, payload) => {
        if (
          (channel === "chat:response:end" ||
            channel === "chat:response:error") &&
          payload &&
          typeof payload === "object" &&
          typeof (payload as { chatId?: unknown }).chatId === "number"
        ) {
          activeChatIds.delete((payload as { chatId: number }).chatId);
        }
        sendFrame(state, channel, payload);
      },
      close: () => {
        // Chats are cancelled by finalizeSession; nothing else to release here.
      },
    });
    return state;
  };

  websocketServer.on("connection", (socket, request) => {
    sockets.add(socket);
    const openedAt = Date.now();
    const requestUrl = new URL(request.url ?? "/", "http://localhost");
    const traceId = requestUrl.searchParams.get("runId") ?? "unknown";
    const resumeId = requestUrl.searchParams.get("resume");
    const resumeAfter = Number(requestUrl.searchParams.get("after") ?? 0) || 0;
    const existing =
      graceMs > 0 && resumeId ? states.get(resumeId) : undefined;
    const state = existing ?? createSessionState(randomUUID(), traceId);
    if (existing) {
      // Resume: stop the grace countdown and take the session over from whatever socket (if any)
      // still holds it. The old socket's close handler sees it no longer owns the session.
      if (state.graceTimer) clearTimeout(state.graceTimer);
      state.graceTimer = undefined;
      state.detachedAt = undefined;
      state.traceId = traceId;
      const previous = state.socket;
      state.socket = null;
      if (previous && previous.readyState === previous.OPEN)
        previous.close(1000, "Superseded by a resumed session");
    }
    state.socket = socket;
    const id = state.id;
    // Same id on resume, so RPCs already carrying x-runtime-session keep working.
    socket.send(JSON.stringify({ channel: "web:session", payload: { id } }));
    if (existing) {
      let replayed = 0;
      for (const frame of state.buffer) {
        if (frame.seq <= resumeAfter) continue;
        if (socket.readyState !== socket.OPEN) break;
        socket.send(frame.data);
        replayed += 1;
      }
      console.info(
        JSON.stringify({
          event: "session_resumed",
          sessionId: id,
          after: resumeAfter,
          replayed,
          oldestBuffered: state.buffer[0]?.seq ?? null,
          activeChats: state.activeChatIds.size,
        }),
      );
    }
    socket.once("close", (code, reason) => {
      console.info(
        JSON.stringify({
          event: "websocket_close",
          endpoint: "/events",
          who: "runtime",
          code,
          reason: reason.toString().slice(0, 120),
          sessionAgeMs: Date.now() - openedAt,
          bufferedBytes: socket.bufferedAmount,
          superseded: state.socket !== socket,
        }),
      );
      sockets.delete(socket);
      if (state.socket !== socket) return;
      state.socket = null;
      if (graceMs > 0 && state.activeChatIds.size > 0) {
        // Keep the running chat: a dropped connection must not throw away a paid-for build.
        state.detachedAt = Date.now();
        console.info(
          JSON.stringify({
            event: "session_detached",
            sessionId: id,
            graceMs,
            activeChats: state.activeChatIds.size,
          }),
        );
        armGraceTimer(state);
        return;
      }
      finalizeSession(state);
    });
  });
  server.on("upgrade", (request, socket, head) => {
    const requestPath = new URL(request.url ?? "/", "http://localhost").pathname;
    if (requestPath !== "/events" || !authorized(request, secret)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    websocketServer.handleUpgrade(request, socket, head, (websocket) => {
      websocketServer.emit("connection", websocket, request);
    });
  });

  const host = options.host ?? "127.0.0.1";
  // A runtime inside a Cloudflare Sandbox is reached from outside its container by the sandbox Worker, so it
  // must listen on all interfaces there. That is allowed only for the isolated web runtime (the container's
  // only exposure is the signed Worker, and every RPC still needs the bearer secret).
  const isolatedWebRuntime = process.env.DYAD_WEB_RUNTIME === "1";
  if (
    host !== "127.0.0.1" &&
    host !== "::1" &&
    host !== "localhost" &&
    !(isolatedWebRuntime && host === "0.0.0.0")
  ) {
    throw new Error("RPC server may bind only to loopback");
  }
  server.listen(options.port ?? 0, host);
  return {
    server,
    address: () => server.address(),
    close: () =>
      new Promise((resolve, reject) => {
        for (const state of states.values()) {
          if (state.graceTimer) clearTimeout(state.graceTimer);
        }
        for (const socket of sockets) socket.close();
        websocketServer.close();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
