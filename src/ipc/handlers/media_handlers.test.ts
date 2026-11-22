import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apps } from "@/db/schema";
import { DyadErrorKind } from "@/errors/dyad_error";
import { activeRecordings } from "@/ipc/services/recording_registry";
import { DYAD_MEDIA_DIR_NAME } from "@/ipc/utils/media_path_utils";
import {
  type HandlerTestHarness,
  setupHandlerTestHarness,
} from "@/testing/handler_test_harness";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  app: {
    getPath: vi.fn(() => path.join(os.tmpdir(), "dyad-media-user-data")),
    getAppPath: vi.fn(() => process.cwd()),
  },
  shell: { openPath: vi.fn() },
}));

const { registerMediaHandlers } = await import("./media_handlers");

describe("media move recording admission", () => {
  let harness: HandlerTestHarness;
  let tempRoot: string;

  beforeEach(() => {
    activeRecordings.clear();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dyad-media-handler-"));
    harness = setupHandlerTestHarness();
    registerMediaHandlers();
  });

  afterEach(() => {
    activeRecordings.clear();
    harness.dispose();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("refuses when the target app is recording", async () => {
    activeRecordings.set(8, {
      appId: 8,
      stop: () => {},
      done: Promise.resolve({ envRestored: true }),
    });

    await expect(
      harness.invokeHandler("move-media-file", {
        sourceAppId: 7,
        targetAppId: 8,
        fileName: "image.png",
      }),
    ).rejects.toMatchObject({ kind: DyadErrorKind.Precondition });
  });

  it("allows a move out of a recording source when the target is free", async () => {
    const sourcePath = path.join(tempRoot, "source");
    const targetPath = path.join(tempRoot, "target");
    const sourceMediaPath = path.join(sourcePath, DYAD_MEDIA_DIR_NAME);
    fs.mkdirSync(sourceMediaPath, { recursive: true });
    fs.mkdirSync(targetPath, { recursive: true });
    fs.writeFileSync(path.join(sourceMediaPath, "image.png"), "image");
    const [sourceApp, targetApp] = harness.db
      .insert(apps)
      .values([
        { name: "Source", path: sourcePath },
        { name: "Target", path: targetPath },
      ])
      .returning()
      .all();
    activeRecordings.set(sourceApp.id, {
      appId: sourceApp.id,
      stop: () => {},
      done: Promise.resolve({ envRestored: true }),
    });

    await expect(
      harness.invokeHandler("move-media-file", {
        sourceAppId: sourceApp.id,
        targetAppId: targetApp.id,
        fileName: "image.png",
      }),
    ).resolves.toBeUndefined();

    expect(fs.existsSync(path.join(sourceMediaPath, "image.png"))).toBe(false);
    expect(
      fs.existsSync(path.join(targetPath, DYAD_MEDIA_DIR_NAME, "image.png")),
    ).toBe(true);
  });
});

describe("get-media-file-data", () => {
  let harness: HandlerTestHarness;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dyad-media-data-"));
    harness = setupHandlerTestHarness();
    registerMediaHandlers();
  });

  afterEach(() => {
    harness.dispose();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  function seedApp() {
    const appPath = path.join(tempRoot, "app");
    const mediaPath = path.join(appPath, DYAD_MEDIA_DIR_NAME);
    fs.mkdirSync(mediaPath, { recursive: true });
    fs.writeFileSync(path.join(mediaPath, "generated_logo_1.png"), "png-bytes");
    fs.writeFileSync(path.join(appPath, "secret.png"), "outside-media");
    const [app] = harness.db
      .insert(apps)
      .values([{ name: "App", path: appPath }])
      .returning()
      .all();
    return app;
  }

  it("returns the base64 data and MIME type of a generated media file", async () => {
    // Regression for Step 2 run 10: the web builder called this channel and
    // got HTTP 500 because v5-core did not define it.
    const app = seedApp();
    await expect(
      harness.invokeHandler("get-media-file-data", {
        appId: app.id,
        fileName: "generated_logo_1.png",
      }),
    ).resolves.toEqual({
      mimeType: "image/png",
      base64: Buffer.from("png-bytes").toString("base64"),
    });
  });

  it("refuses paths outside the app's media directory", async () => {
    const app = seedApp();
    await expect(
      harness.invokeHandler("get-media-file-data", {
        appId: app.id,
        fileName: "../../secret.png",
      }),
    ).rejects.toBeDefined();
  });

  it("reports a missing media file as not found", async () => {
    const app = seedApp();
    await expect(
      harness.invokeHandler("get-media-file-data", {
        appId: app.id,
        fileName: "missing.png",
      }),
    ).rejects.toMatchObject({ kind: DyadErrorKind.NotFound });
  });
});
