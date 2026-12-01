import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { R2Store } from "./r2.js";

/** Real R2 round trip (staging bucket): presigned PUT from "a sandbox", then HEAD, list and delete from core. */
const enabled = process.env.RUN_REMOTE === "1" && Boolean(process.env.R2_REMOTE_ENV);

function loadEnv(file: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match && match[2] !== "") env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

describe.skipIf(!enabled)("R2Store against the staging bucket", () => {
  it("presigned uploads are visible to head, list and delete under the same key", async () => {
    const env = loadEnv(path.resolve(process.cwd(), process.env.R2_REMOTE_ENV!));
    const store = R2Store.fromEnv({ ...env, R2_BUCKET_WORKSPACES: "seltra-routes-staging", R2_BUCKET_NAME: "" }) as R2Store;
    const prefix = `sites/r2probe/probe${Date.now()}`;
    const key = `${prefix}/files/assets/index-B_qp_ZJX.css`;
    // Large and compressible on purpose: this is the case that once read back as size 0.
    const body = Buffer.from("body{color:red}\n".repeat(4096));
    const url = store.presign("PUT", key, 300);
    const put = await fetch(url, { method: "PUT", body, headers: { "content-type": "text/css" } });
    const head = await store.head(key).catch((error) => ({ error: String(error?.code ?? error) }));
    const listed = await store.list(`${prefix}/`);
    console.info(JSON.stringify({ putStatus: put.status, head, listed }));
    for (const item of listed) await store.delete(item);
    expect(put.status).toBe(200);
    expect(listed).toEqual([key]);
    expect(head).toEqual({ size: body.length });
  });
});
