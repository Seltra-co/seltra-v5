import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { classifyProbe, retryTemporary } from "./probe-policy.mjs";

const good = { status: 200, streams: true };
const row = (compat, run = good) => ({ compat, run });

test("a bad moment is temporary, a configuration mistake is broken", () => {
  assert.equal(classifyProbe(row(good)), "ok");
  for (const status of [200, 408, 429, 500, 503, "TIMEOUT", "ERROR"])
    assert.equal(
      classifyProbe(row(good, { status, streams: false })),
      "temporary",
      String(status),
    );
  for (const status of [400, 401, 403, 404])
    assert.equal(
      classifyProbe(row({ status, streams: false })),
      "broken",
      String(status),
    );
});

test("only temporary results are retried, and only a few times", async () => {
  let calls = 0;
  const options = { sleep: async () => {} };
  assert.equal(
    await retryTemporary(
      async () => (++calls < 2 ? "busy" : "ok"),
      (r) => r === "busy",
      options,
    ),
    "ok",
  );
  assert.equal(calls, 2);
  calls = 0;
  await retryTemporary(
    async () => (++calls, "busy"),
    (r) => r === "busy",
    options,
  );
  assert.equal(calls, 3);
});

// The real startup script, with the provider faked.
const script = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "probe-model.mjs",
);

function startWith(scenario) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
  const envFile = path.join(dir, ".env.web");
  fs.writeFileSync(
    envFile,
    "MODEL_ACCOUNT_ID=test\nMODEL_API_KEY=test\nAI_MODEL_DEFAULT=@cf/a\nAI_MODEL_FAST=@cf/b\n",
  );
  const fake = path.join(dir, "fake-fetch.mjs");
  fs.writeFileSync(
    fake,
    `let runs = 0;
const scenario = ${JSON.stringify(scenario)};
globalThis.setTimeout = ((real) => (fn, ms, ...rest) => real(fn, Math.min(ms, 20), ...rest))(globalThis.setTimeout);
globalThis.fetch = async (url, options = {}) => {
  if (String(url).includes("/models/search")) {
    if (scenario === "bad-key") return new Response("{}", { status: 401 });
    if (scenario === "catalog-down") return new Response("{}", { status: 503 });
    return Response.json({ result: [] });
  }
  const body = JSON.parse(options.body);
  if (body.tools) return Response.json({ choices: [] });
  const fast = String(url).includes("@cf/b") || body.model === "@cf/b";
  if (fast && scenario === "no-such-model") return Response.json({ error: { message: "no such model" } }, { status: 404 });
  if (fast && String(url).includes("/ai/run/")) {
    runs += 1;
    if (scenario === "always-empty" || (scenario === "one-empty-reply" && runs === 1)) return new Response("");
  }
  return new Response("data: ok");
};
`,
  );
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    DYAD_WEB_ENV_FILE: envFile,
  };
  const result = spawnSync(
    process.execPath,
    ["--import", pathToFileURL(fake).href, script],
    { env, encoding: "utf8" },
  );
  fs.rmSync(dir, { recursive: true, force: true });
  return { code: result.status, output: result.stdout + result.stderr };
}

test("one empty reply is retried and Core starts", () => {
  const { code, output } = startWith("one-empty-reply");
  assert.equal(code, 0, output);
  assert.match(output, /passed both streaming paths/);
});

test("a provider that stays unhealthy only warns", () => {
  for (const scenario of ["always-empty", "catalog-down"]) {
    const { code, output } = startWith(scenario);
    assert.equal(code, 0, output);
  }
  assert.match(startWith("always-empty").output, /Starting anyway/);
});

test("a wrong key or a model that does not exist still stops the start", () => {
  for (const scenario of ["bad-key", "no-such-model"]) {
    const { code, output } = startWith(scenario);
    assert.notEqual(code, 0, output);
  }
});
