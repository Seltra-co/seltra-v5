import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({
  db: {
    query: {
      apps: {
        findMany: vi.fn(async () => [
          { id: 1, name: "BeeJu Service", path: "beeju-service-modern-project" },
        ]),
      },
    },
  },
}));

import { request as httpRequest } from "node:http";
import { ipcMain, resetForTesting } from "./electron-shim";
import { createRpcServer } from "./rpc_server";
import {
  createIpcErrorEnvelope,
  createIpcSuccessEnvelope,
} from "../ipc/contracts/core";
import { DyadError, DyadErrorKind } from "../errors/dyad_error";

function call(
  base: string,
  method: "GET" | "POST",
  route: string,
  headers: Record<string, string>,
  body?: unknown,
) {
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const request = httpRequest(base + route, { method, headers }, (response) => {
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
    });
    request.on("error", reject);
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

describe("internal app routes", () => {
  const original = process.env.DYAD_APPS_DIR;
  afterEach(() => {
    resetForTesting();
    if (original === undefined) delete process.env.DYAD_APPS_DIR;
    else process.env.DYAD_APPS_DIR = original;
  });

  async function start() {
    const rpc = createRpcServer({ secret: "internal-secret", port: 0 });
    await new Promise<void>((resolve) => rpc.server.once("listening", resolve));
    const address = rpc.address();
    if (!address || typeof address === "string") throw new Error("No TCP address");
    return {
      rpc,
      base: `http://127.0.0.1:${address.port}`,
      auth: { authorization: "Bearer internal-secret", "content-type": "application/json" },
    };
  }

  it("requires the runtime secret", async () => {
    const t = await start();
    expect((await call(t.base, "GET", "/internal/apps", {})).status).toBe(401);
    expect((await call(t.base, "POST", "/internal/apps/register", {}, {})).status).toBe(401);
    await t.rpc.close();
  });

  it("lists the apps in the runtime database", async () => {
    const t = await start();
    const result = await call(t.base, "GET", "/internal/apps", t.auth);
    expect(result.status).toBe(200);
    expect(result.json).toEqual({
      ok: true,
      apps: [{ id: 1, name: "BeeJu Service", path: "beeju-service-modern-project" }],
    });
    await t.rpc.close();
  });

  it("registers a restored folder through import-app without copying it", async () => {
    const root = path.resolve("/workspace-test/apps");
    process.env.DYAD_APPS_DIR = root;
    const invoked: unknown[] = [];
    // Real handlers answer with an envelope, like the one safe_handle produces.
    ipcMain.handle("import-app", (_event, params) => {
      invoked.push(params);
      return createIpcSuccessEnvelope({ appId: 7, chatId: 9 });
    });
    const t = await start();
    const folder = path.join(root, "beeju-service");
    const result = await call(t.base, "POST", "/internal/apps/register", t.auth, {
      path: folder,
      name: " BeeJu Service ",
    });
    expect(result.json).toEqual({ ok: true, appId: 7 });
    expect(invoked).toEqual([{ path: folder, appName: "BeeJu Service", skipCopy: true }]);
    await t.rpc.close();
  });

  it("reports a handler error envelope (duplicate name) as an error, not as success", async () => {
    process.env.DYAD_APPS_DIR = path.resolve("/workspace-test/apps");
    ipcMain.handle("import-app", () =>
      createIpcErrorEnvelope(
        new DyadError("An app with this name already exists", DyadErrorKind.Conflict),
      ),
    );
    const t = await start();
    const result = await call(t.base, "POST", "/internal/apps/register", t.auth, {
      path: path.join(path.resolve("/workspace-test/apps"), "dup"),
      name: "Dup",
    });
    expect(result.status).toBe(409);
    expect(result.json.ok).toBe(false);
    expect(result.json.error.message).toContain("already exists");
    await t.rpc.close();
  });

  it("does not report success when the runtime returns no app id", async () => {
    process.env.DYAD_APPS_DIR = path.resolve("/workspace-test/apps");
    ipcMain.handle("import-app", () => createIpcSuccessEnvelope({}));
    const t = await start();
    const result = await call(t.base, "POST", "/internal/apps/register", t.auth, {
      path: path.join(path.resolve("/workspace-test/apps"), "x"),
      name: "X",
    });
    expect(result.status).toBe(500);
    await t.rpc.close();
  });

  it("refuses anything that is not a direct child of the apps directory", async () => {
    const root = path.resolve("/workspace-test/apps");
    process.env.DYAD_APPS_DIR = root;
    let called = 0;
    ipcMain.handle("import-app", () => {
      called += 1;
      return { appId: 1, chatId: 1 };
    });
    const t = await start();
    for (const body of [
      { path: path.resolve("/etc"), name: "x" },
      { path: path.join(root, "a", "b"), name: "x" },
      { path: path.join(root, "..", "elsewhere"), name: "x" },
      { path: root, name: "x" },
      { path: path.join(root, "ok"), name: "   " },
      { path: 5, name: "x" },
    ]) {
      const result = await call(t.base, "POST", "/internal/apps/register", t.auth, body);
      expect(result.status).toBe(400);
    }
    expect(called).toBe(0);
    await t.rpc.close();
  });

  it("refuses to register anything when no apps directory is configured", async () => {
    delete process.env.DYAD_APPS_DIR;
    const t = await start();
    const result = await call(t.base, "POST", "/internal/apps/register", t.auth, {
      path: path.resolve("/workspace/apps/x"),
      name: "x",
    });
    expect(result.status).toBe(400);
    await t.rpc.close();
  });
});
