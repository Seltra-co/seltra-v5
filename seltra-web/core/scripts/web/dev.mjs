//web/dev.mjs
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseDotenv } from "dotenv";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const envFile = path.resolve(
  process.env.DYAD_WEB_ENV_FILE || path.join(root, ".env.web"),
);
const exampleFile = path.join(root, ".env.web.example");
const stateDir = path.resolve(
  process.env.DYAD_WEB_STATE_DIR || path.join(root, ".web-dev"),
);
const secretsFile = path.join(stateDir, "secrets.json");
const logsDir = path.join(stateDir, "logs");
const npmCli =
  process.env.npm_execpath ||
  path.join(
    path.dirname(process.execPath),
    "node_modules",
    "npm",
    "bin",
    "npm-cli.js",
  );

function systemEnv() {
  const allowed = [
    "PATH",
    "SystemRoot",
    "SYSTEMROOT",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "HOME",
    "APPDATA",
    "LOCALAPPDATA",
    "COMSPEC",
  ];
  return Object.fromEntries(
    allowed.flatMap((key) =>
      process.env[key] === undefined ? [] : [[key, process.env[key]]],
    ),
  );
}

// Newest modification time under a file or directory (node_modules and build output excluded).
function newestMtime(target) {
  const full = path.join(root, target);
  let stat;
  try { stat = fs.statSync(full); } catch { return 0; }
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = stat.mtimeMs;
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "dist-web" || entry.name === ".git") continue;
    newest = Math.max(newest, newestMtime(path.join(target, entry.name)));
  }
  return newest;
}
// True when the output is missing or any input is newer than it.
function isStale(output, inputs) {
  let built;
  try { built = fs.statSync(path.join(root, output)).mtimeMs; } catch { return true; }
  return inputs.some((input) => newestMtime(input) > built);
}

function runNode(args, options = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    env: systemEnv(),
    stdio: "inherit",
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error("Command failed: node " + args.join(" "));
}

function runNpm(args) {
  if (!fs.existsSync(npmCli))
    throw new Error(
      "Could not locate npm's JavaScript CLI for the runtime native preflight.",
    );
  const result = spawnSync(process.execPath, [npmCli, ...args], {
    cwd: root,
    env: systemEnv(),
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error("npm " + args.join(" ") + " failed.");
}

async function canUseRuntimeNative() {
  try {
    const runtimeRequire = createRequire(
      path.join(root, "runtime/native/package.json"),
    );
    const Database = runtimeRequire("better-sqlite3");
    for (const name of ["node-pty", "dugite", "@vscode/ripgrep", "ssh2"])
      runtimeRequire(name);
    const db = new Database(":memory:");
    db.prepare("select 1").get();
    db.close();
    return true;
  } catch {
    return false;
  }
}

function makeSecret(size = 32) {
  return randomBytes(size).toString("hex");
}

async function readOrCreateSecrets() {
  await fsp.mkdir(stateDir, { recursive: true });
  try {
    return JSON.parse(await fsp.readFile(secretsFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const value = {
    RUNTIME_RPC_SECRET: makeSecret(),
    RUNTIME_SECRETS_KEY: makeSecret(),
    GATEWAY_JWT_SECRET: makeSecret(),
    WORKSPACE_MODEL_TOKEN: makeSecret(),
    GATEWAY_WORKSPACE_ID: makeSecret(6),
  };
  await fsp.writeFile(secretsFile, JSON.stringify(value, null, 2), {
    mode: 0o600,
  });
  if (process.platform !== "win32") await fsp.chmod(secretsFile, 0o600);
  return value;
}

async function portIsFree(port, host) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });
}

async function reserveRandomLoopbackPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string")
        return reject(new Error("Could not reserve a runtime port."));
      probe.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

async function waitForHttp(url, child, label, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(label + " exited before becoming ready.");
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) return;
    } catch {
      /* retry until the startup deadline */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(label + " did not become ready within " + timeoutMs + " ms.");
}

async function waitForTcp(port, child, label, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(label + " exited before becoming ready.");
    try {
      await new Promise((resolve, reject) => {
        const socket = net.createConnection(port, "127.0.0.1", resolve);
        socket.once("error", reject);
        socket.once("connect", () => socket.end());
      });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(label + " did not become ready within " + timeoutMs + " ms.");
}

function killTree(child) {
  if (!child || child.exitCode !== null || child.killed || !child.pid)
    return Promise.resolve();
  if (process.platform === "win32") {
    spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    });
    return Promise.resolve();
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
      resolve();
    }, 2_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

let runtime;
let gateway;
let cleanupPromise;
const logStreams = [];
async function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    await Promise.all([killTree(gateway), killTree(runtime)]);
    for (const stream of logStreams) stream.end();
  })();
  return cleanupPromise;
}

let signalReceived = false;
const onSignal = () => {
  signalReceived = true;
  void cleanup();
};
process.once("SIGINT", onSignal);
process.once("SIGTERM", onSignal);

try {
  const version = process.versions.node.split(".").map(Number);
  if (version[0] !== 24)
    throw new Error("web:dev requires Node 24; found " + process.version + ".");
  if (!fs.existsSync(envFile)) {
    await fsp.copyFile(exampleFile, envFile);
    console.error(
      "Created .env.web. Fill in GATEWAY_ADMIN_EMAIL, GATEWAY_ADMIN_PASSWORD, and the model provider values you have (MODEL_API_KEY, MODEL_ACCOUNT_ID, or MODEL_BASE_URL), then rerun npm run web:dev.",
    );
    process.exitCode = 1;
    process.exit();
  }
  const fileConfig = parseDotenv(await fsp.readFile(envFile));
  const config = { ...fileConfig, ...process.env };
  for (const key of ["MODEL_BASE_URL"]) {
    if (typeof config[key] === "string")
      config[key] = config[key].replaceAll(
        "${MODEL_ACCOUNT_ID}",
        config.MODEL_ACCOUNT_ID || "",
      );
  }
  const configuredNames = [
    "MODEL_API_KEY",
    "MODEL_ACCOUNT_ID",
    "MODEL_BASE_URL",
    "AI_MODEL_DEFAULT",
    "AI_MODEL_FALLBACKS",
    "AI_MODEL_REASONING",
    "AI_MODEL_FAST",
    "AI_MODEL_VISION",
    "AI_MODEL_IMAGE",
  ].filter((name) => Boolean(config[name]?.trim()));
  console.log(
    "Web model configuration set: " + (configuredNames.join(", ") || "none"),
  );
  const missing = ["GATEWAY_ADMIN_EMAIL", "GATEWAY_ADMIN_PASSWORD"].filter(
    (key) => !config[key]?.trim(),
  );
  if (missing.length)
    throw new Error(".env.web must set: " + missing.join(", "));
  if (
    !config.MODEL_API_KEY ||
    (!config.MODEL_BASE_URL && !config.MODEL_ACCOUNT_ID)
  ) {
    console.warn(
      "Model chat is not configured; the login and UI will still start.",
    );
  }
  if (
    (config.AI_PROVIDER || "cloudflare") === "cloudflare" &&
    config.MODEL_API_KEY &&
    config.MODEL_ACCOUNT_ID &&
    config.DYAD_WEB_SKIP_MODEL_PROBE !== "1"
  ) {
    const probeEnv = Object.fromEntries(
      [
        "MODEL_API_KEY",
        "MODEL_ACCOUNT_ID",
        "MODEL_BASE_URL",
        "AI_MODEL_DEFAULT",
        "AI_MODEL_FALLBACKS",
        "AI_MODEL_REASONING",
        "AI_MODEL_FAST",
      ]
        .filter((name) => config[name])
        .map((name) => [name, config[name]]),
    );
    runNode(["scripts/web/probe-model.mjs"], {
      env: { ...systemEnv(), DYAD_WEB_ENV_FILE: envFile, ...probeEnv },
    });
  }
  const gatewayPort = Number(config.GATEWAY_PORT || 8080);
  const gatewayOrigin = `http://localhost:${gatewayPort}`;
  if (gatewayPort !== 8080 && config.SELTRA_WEB_E2E !== "1")
    throw new Error(
      "M1 requires GATEWAY_PORT=8080 outside the isolated E2E harness.",
    );
  if (!(await portIsFree(gatewayPort, config.GATEWAY_HOST || "127.0.0.1"))) {
    throw new Error(`Gateway port ${gatewayPort} is already in use.`);
  }

  if (!(await canUseRuntimeNative())) {
    console.log(
      "Installing pinned runtime/native modules for Node ABI " +
        process.versions.modules +
        ".",
    );
    runNpm([
      "install",
      "--prefix",
      "runtime/native",
      "--no-audit",
      "--no-fund",
    ]);
    if (!(await canUseRuntimeNative()))
      throw new Error(
        "runtime/native modules are still unavailable after installation.",
      );
  }
  const skipElectronAbiCheck =
    config.SKIP_ELECTRON_ABI_CHECK === "1" ||
    (config.SKIP_ELECTRON_ABI_CHECK !== "0" &&
      config.NODE_ENV !== "production");
  runNode([
    "scripts/web/check-abi.mjs",
    ...(skipElectronAbiCheck ? ["--skip-electron"] : []),
  ]);

  const secrets = await readOrCreateSecrets();
  const runtimePort = await reserveRandomLoopbackPort();
  const runtimeUserData = path.join(stateDir, "userData");
  const runtimeApps = path.join(stateDir, "apps");
  await Promise.all([
    fsp.mkdir(runtimeUserData, { recursive: true }),
    fsp.mkdir(runtimeApps, { recursive: true }),
    fsp.mkdir(path.join(stateDir, "tmp"), { recursive: true }),
    fsp.mkdir(logsDir, { recursive: true }),
  ]);

  if (process.env.DYAD_WEB_SKIP_BUILD === "1") {
    for (const output of [
      "dist/runtime/runtime_main.js",
      "server/dist/main.mjs",
    ]) {
      if (!fs.existsSync(path.join(root, output)))
        throw new Error("Cannot skip web build; missing " + output + ".");
    }
  } else {
    // The vite UI build is the slow step (4 to 9 minutes). Rebuild a step only when something it reads is newer than
    // what it produced; the gateway bundle is quick, so it always runs. DYAD_WEB_FORCE_BUILD=1 rebuilds everything.
    const force = process.env.DYAD_WEB_FORCE_BUILD === "1";
    if (force || isStale("dist/runtime/runtime_main.js", ["src", "scripts/build-runtime.mjs", "package.json", "tsconfig.json"])) {
      runNode(["scripts/build-runtime.mjs"]);
    } else console.log("[web:dev] runtime is up to date; skipping its build");
    runNode(["scripts/web/build-gateway.mjs"]);
    // The core web UI (dist-web, the old desktop renderer served at the gateway root) is not part of the Seltra product:
    // the Seltra frontend is its own app and the gateway only serves dist-web to a signed-in browser on its root path.
    // Building it is opt-in (DYAD_WEB_BUILD_UI=1); without it that one page answers 503 and everything else is unaffected.
    const buildUi = process.env.DYAD_WEB_BUILD_UI === "1";
    if (buildUi && (force || isStale("dist-web/index.html", ["src", "index.html", "vite.web.config.mts", "package.json", "tsconfig.json", "public"]))) {
      runNode([
        "node_modules/vite/bin/vite.js",
        "build",
        "--config",
        "vite.web.config.mts",
      ]);
    } else console.log(buildUi ? "[web:dev] web UI is up to date; skipping the vite build" : "[web:dev] core web UI build skipped (not used by Seltra; set DYAD_WEB_BUILD_UI=1 to build it)");
  }

  const sharedEnv = systemEnv();
  const isWebDeployment = config.SKIP_ELECTRON_ABI_CHECK === "1";
  const runtimeStartupTimeoutMs = Number.parseInt(
    config.DYAD_WEB_RUNTIME_STARTUP_TIMEOUT_MS ||
      (isWebDeployment ? "60000" : "180000"),
    10,
  );
  const gatewayStartupTimeoutMs = Number.parseInt(
    config.DYAD_WEB_GATEWAY_STARTUP_TIMEOUT_MS || "60000",
    10,
  );
  if (
    !Number.isSafeInteger(runtimeStartupTimeoutMs) ||
    runtimeStartupTimeoutMs <= 0
  )
    throw new Error(
      "DYAD_WEB_RUNTIME_STARTUP_TIMEOUT_MS must be a positive integer.",
    );
  if (
    !Number.isSafeInteger(gatewayStartupTimeoutMs) ||
    gatewayStartupTimeoutMs <= 0
  )
    throw new Error(
      "DYAD_WEB_GATEWAY_STARTUP_TIMEOUT_MS must be a positive integer.",
    );
  const runtimeEnv = {
    ...sharedEnv,
    NODE_ENV: config.NODE_ENV || "development",
    DYAD_WEB_RUNTIME: "1",
    DYAD_WEB_RUNTIME_ENTRY: "1",
    WEB_APP_READY_TIMEOUT_MS: config.WEB_APP_READY_TIMEOUT_MS || "600000",
    WEB_APP_READY_NO_PROGRESS_MS:
      config.WEB_APP_READY_NO_PROGRESS_MS || "120000",
    SELTRA_BUILDER_CONTEXT_WINDOW:
      config.SELTRA_BUILDER_CONTEXT_WINDOW || "262144",
    SELTRA_PLANNER_CONTEXT_WINDOW:
      config.SELTRA_PLANNER_CONTEXT_WINDOW || "24000",
    SELTRA_FAST_CONTEXT_WINDOW: config.SELTRA_FAST_CONTEXT_WINDOW || "64000",
    SELTRA_VISION_CONTEXT_WINDOW:
      config.SELTRA_VISION_CONTEXT_WINDOW || "64000",
    SELTRA_BUILDER_MAX_OUTPUT_TOKENS:
      config.SELTRA_BUILDER_MAX_OUTPUT_TOKENS || "16384",
    SELTRA_BUILDER_FALLBACK_MAX_OUTPUT_TOKENS:
      config.SELTRA_BUILDER_FALLBACK_MAX_OUTPUT_TOKENS || "8192",
    SELTRA_PLANNER_MAX_OUTPUT_TOKENS:
      config.SELTRA_PLANNER_MAX_OUTPUT_TOKENS || "16384",
    SELTRA_FAST_MAX_OUTPUT_TOKENS:
      config.SELTRA_FAST_MAX_OUTPUT_TOKENS || "8192",
    SELTRA_VISION_MAX_OUTPUT_TOKENS:
      config.SELTRA_VISION_MAX_OUTPUT_TOKENS || "8192",
    SELTRA_ORCHESTRATION_ENABLED:
      config.SELTRA_ORCHESTRATION_ENABLED === "1" ? "1" : "0",
    SELTRA_DESIGN_INTELLIGENCE_ENABLED:
      config.SELTRA_DESIGN_INTELLIGENCE_ENABLED === "1" ? "1" : "0",
    SELTRA_BROWSER_QA_ENABLED:
      config.SELTRA_BROWSER_QA_ENABLED === "1" ? "1" : "0",
    SELTRA_MULTIMODAL_INPUT_ENABLED:
      config.SELTRA_MULTIMODAL_INPUT_ENABLED === "1" ? "1" : "0",
    // The hosted runtime has no interactive TTY; pnpm uses CI mode to make
    // safe dependency-directory reconciliation decisions without prompting.
    CI: "true",
    DYAD_USER_DATA: runtimeUserData,
    DYAD_APPS_DIR: runtimeApps,
    DYAD_TMP_DIR: path.join(stateDir, "tmp"),
    DYAD_WORKSPACE_ID: secrets.GATEWAY_WORKSPACE_ID,
    PREVIEW_BASE_DOMAIN: config.PREVIEW_BASE_DOMAIN || "localhost",
    PREVIEW_PUBLIC_SCHEME: config.PREVIEW_PUBLIC_SCHEME || "http",
    // PREVIEW_PUBLIC_PORT: String(config.PREVIEW_PUBLIC_PORT || gatewayPort),
    PREVIEW_PUBLIC_PORT:
      config.PREVIEW_PUBLIC_SCHEME === "https"
        ? ""
        : String(config.PREVIEW_PUBLIC_PORT || gatewayPort),
    WEB_RUNTIME_FRAME_ANCESTORS: (
      config.GATEWAY_ALLOWED_ORIGINS || gatewayOrigin
    )
      .split(",")
      .map((origin) => new URL(origin.trim()).origin)
      .join(" "),
    RUNTIME_RPC_HOST: "127.0.0.1",
    RUNTIME_RPC_PORT: String(runtimePort),
    RUNTIME_RPC_SECRET: secrets.RUNTIME_RPC_SECRET,
    RUNTIME_SECRETS_KEY: secrets.RUNTIME_SECRETS_KEY,
    WORKSPACE_MODEL_TOKEN: secrets.WORKSPACE_MODEL_TOKEN,
    MODEL_GATEWAY_URL: "http://127.0.0.1:" + gatewayPort + "/v1",
    AI_MODEL_DEFAULT:
      config.AI_MODEL_DEFAULT || "@cf/moonshotai/kimi-k2.7-code",
    AI_MODEL_FALLBACKS:
      config.AI_MODEL_FALLBACKS ||
      "alibaba/qwen3.5-397b-a17b,@cf/qwen/qwen2.5-coder-32b-instruct,@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
    AI_MODEL_TOOL_FALLBACKS:
      config.AI_MODEL_TOOL_FALLBACKS || "alibaba/qwen3.5-397b-a17b",
    AI_MODEL_REASONING: config.AI_MODEL_REASONING || "",
    AI_MODEL_FAST: config.AI_MODEL_FAST || "",
    AI_MODEL_VISION: config.AI_MODEL_VISION || "",
  };
  const runtimeLog = fs.createWriteStream(path.join(logsDir, "runtime.log"), {
    flags: isWebDeployment ? "a" : "w",
  });
  logStreams.push(runtimeLog);
  // The local runtime serves only the gateway's own dev-admin login. Seltra users always run in a tenant
  // runtime (a Cloudflare Sandbox), so a production deployment that serves no builder UI sets
  // GATEWAY_LOCAL_RUNTIME=0 and skips this process (it needs far more memory than the gateway itself).
  const localRuntimeEnabled = config.GATEWAY_LOCAL_RUNTIME !== "0";
  if (localRuntimeEnabled) {
    runtime = spawn(
      process.execPath,
      [
        "--require",
        path.join(root, "scripts/web/native-require-hook.cjs"),
        path.join(root, "dist/runtime/runtime_main.js"),
      ],
      {
        cwd: root,
        env: runtimeEnv,
        stdio: ["ignore", "pipe", "pipe"],
        detached: process.platform !== "win32",
      },
    );
    runtime.stdout.pipe(runtimeLog);
    runtime.stderr.pipe(runtimeLog);
    await waitForTcp(runtimePort, runtime, "Runtime", runtimeStartupTimeoutMs);
  } else {
    console.log("Local runtime disabled (GATEWAY_LOCAL_RUNTIME=0); Seltra users run in tenant runtimes.");
  }

  const gatewayEnv = {
    ...sharedEnv,
    NODE_ENV: config.NODE_ENV || "development",
    GATEWAY_HOST: config.GATEWAY_HOST || "127.0.0.1",
    GATEWAY_PUBLIC_HOSTS: config.GATEWAY_PUBLIC_HOSTS || "",
    GATEWAY_PORT: String(gatewayPort),
    GATEWAY_ALLOWED_ORIGINS: config.GATEWAY_ALLOWED_ORIGINS || gatewayOrigin,
    GATEWAY_ADMIN_EMAIL: config.GATEWAY_ADMIN_EMAIL,
    GATEWAY_ADMIN_PASSWORD: config.GATEWAY_ADMIN_PASSWORD,
    GATEWAY_JWT_SECRET: secrets.GATEWAY_JWT_SECRET,
    CORE_TOKEN_SECRET: config.CORE_TOKEN_SECRET || "",
    CORE_SERVICE_SECRET: config.CORE_SERVICE_SECRET || "",
    NEST_INTERNAL_URL: config.NEST_INTERNAL_URL || "",
    WORKSPACE_ROOT:
      config.WORKSPACE_ROOT || path.join(stateDir, "tenant-workspaces"),
    MAX_ACTIVE_WORKSPACES: config.MAX_ACTIVE_WORKSPACES || "4",
    WORKSPACE_IDLE_TTL_SECONDS:
      config.WORKSPACE_IDLE_TTL_SECONDS || "1800",
    WORKSPACE_CONNECTED_IDLE_TTL_SECONDS:
      config.WORKSPACE_CONNECTED_IDLE_TTL_SECONDS || "900",
    GATEWAY_WORKSPACE_ID: secrets.GATEWAY_WORKSPACE_ID,
    GATEWAY_WS_BUFFER_LIMIT: config.GATEWAY_WS_BUFFER_LIMIT || "4194304",
    RUNTIME_RPC_URL: "http://127.0.0.1:" + runtimePort,
    RUNTIME_RPC_SECRET: secrets.RUNTIME_RPC_SECRET,
    WORKSPACE_MODEL_TOKEN: secrets.WORKSPACE_MODEL_TOKEN,
    PREVIEW_BASE_DOMAIN: config.PREVIEW_BASE_DOMAIN || "localhost",
    PREVIEW_PUBLIC_SCHEME: config.PREVIEW_PUBLIC_SCHEME || "http",
    // PREVIEW_PUBLIC_PORT: String(config.PREVIEW_PUBLIC_PORT || gatewayPort),
    PREVIEW_PUBLIC_PORT:
      config.PREVIEW_PUBLIC_SCHEME === "https"
        ? ""
        : String(config.PREVIEW_PUBLIC_PORT || gatewayPort),
    AI_PROVIDER: config.AI_PROVIDER || "cloudflare",
    AI_MODEL_DEFAULT:
      config.AI_MODEL_DEFAULT || "@cf/moonshotai/kimi-k2.7-code",
    AI_MODEL_FALLBACKS:
      config.AI_MODEL_FALLBACKS ||
      "alibaba/qwen3.5-397b-a17b,@cf/qwen/qwen2.5-coder-32b-instruct,@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
    AI_MODEL_TOOL_FALLBACKS:
      config.AI_MODEL_TOOL_FALLBACKS || "alibaba/qwen3.5-397b-a17b",
    AI_MODEL_REASONING: config.AI_MODEL_REASONING || "",
    AI_MODEL_FAST: config.AI_MODEL_FAST || "",
    AI_MODEL_VISION: config.AI_MODEL_VISION || "",
    AI_MODEL_IMAGE: config.AI_MODEL_IMAGE || "",
    SELTRA_BUILDER_CONTEXT_WINDOW:
      config.SELTRA_BUILDER_CONTEXT_WINDOW || "262144",
    SELTRA_PLANNER_CONTEXT_WINDOW:
      config.SELTRA_PLANNER_CONTEXT_WINDOW || "24000",
    SELTRA_FAST_CONTEXT_WINDOW: config.SELTRA_FAST_CONTEXT_WINDOW || "64000",
    SELTRA_VISION_CONTEXT_WINDOW:
      config.SELTRA_VISION_CONTEXT_WINDOW || "64000",
    SELTRA_BUILDER_MAX_OUTPUT_TOKENS:
      config.SELTRA_BUILDER_MAX_OUTPUT_TOKENS || "16384",
    SELTRA_PLANNER_MAX_OUTPUT_TOKENS:
      config.SELTRA_PLANNER_MAX_OUTPUT_TOKENS || "16384",
    SELTRA_FAST_MAX_OUTPUT_TOKENS:
      config.SELTRA_FAST_MAX_OUTPUT_TOKENS || "8192",
    SELTRA_VISION_MAX_OUTPUT_TOKENS:
      config.SELTRA_VISION_MAX_OUTPUT_TOKENS || "8192",
    SELTRA_ORCHESTRATION_ENABLED:
      config.SELTRA_ORCHESTRATION_ENABLED === "1" ? "1" : "0",
    SELTRA_DESIGN_INTELLIGENCE_ENABLED:
      config.SELTRA_DESIGN_INTELLIGENCE_ENABLED === "1" ? "1" : "0",
    SELTRA_BROWSER_QA_ENABLED:
      config.SELTRA_BROWSER_QA_ENABLED === "1" ? "1" : "0",
    SELTRA_MULTIMODAL_INPUT_ENABLED:
      config.SELTRA_MULTIMODAL_INPUT_ENABLED === "1" ? "1" : "0",
    MODEL_API_KEY: config.MODEL_API_KEY || "",
    MODEL_ACCOUNT_ID: config.MODEL_ACCOUNT_ID || "",
    MODEL_BASE_URL: config.MODEL_BASE_URL || "",
    MODEL_MAX_TOKENS_PER_RUN: config.MODEL_MAX_TOKENS_PER_RUN || "6000000",
    MODEL_MAX_TOKENS_PER_WORKSPACE:
      config.MODEL_MAX_TOKENS_PER_WORKSPACE || "6000000",
    MODEL_MAX_REQUESTS_PER_RUN: config.MODEL_MAX_REQUESTS_PER_RUN || "100",
    MODEL_MAX_REQUESTS_PER_WORKSPACE:
      config.MODEL_MAX_REQUESTS_PER_WORKSPACE || "1000",
    MODEL_MAX_WALL_CLOCK_SECONDS: config.MODEL_MAX_WALL_CLOCK_SECONDS || "3600",
    MODEL_MAX_CONCURRENT_REQUESTS: config.MODEL_MAX_CONCURRENT_REQUESTS || "4",
    WEB_DIST_DIR: path.join(root, "dist-web"),
    CONTROL_DIR: path.join(stateDir, "control"),
  };
  if (config.FIGMA_ACCESS_TOKEN?.trim())
    gatewayEnv.FIGMA_ACCESS_TOKEN = config.FIGMA_ACCESS_TOKEN;
  if (config.DATABASE_URL) gatewayEnv.DATABASE_URL = config.DATABASE_URL;
  // Step 3A: the launcher builds the gateway env from an explicit list, so the execution provider and the
  // sandbox gateway settings must be forwarded here or the gateway silently falls back to `host`.
  for (const name of [
    "EXECUTION_PROVIDER",
    "SANDBOX_GATEWAY_URL",
    "SANDBOX_GATEWAY_SIGNING_SECRET",
    "SANDBOX_ENGINE_URL",
    "CORE_PUBLIC_URL",
    // Durability (save a finished build to a private GitHub repo and restore it): the gateway mints
    // the short-lived GitHub App tokens, so it needs the App settings. Never forwarded to the sandbox.
    "GITHUB_ORG",
    "GITHUB_APP_ID",
    "GITHUB_INSTALLATION_ID",
    "GITHUB_APP_PRIVATE_KEY",
    "GITHUB_REPO_PREFIX",
    "PUBLISH_GIT_AUTHOR_NAME",
    "PUBLISH_GIT_AUTHOR_EMAIL",
    "DURABILITY_ENABLED",
    // Step 3E publish: PUBLISH_PROVIDER=cloudflare builds in the sandbox and serves from R2 (R2_BUCKET_SITES,
    // default R2_BUCKET_ROUTES); otherwise Vercel. PUBLISH_DIRECT_URL is read by the Backend.
    "PUBLISH_ENABLED",
    "PUBLISH_PROVIDER",
    "R2_BUCKET_SITES",
    "PUBLISH_ROOT_DOMAIN",
    "PUBLISH_DIRECT_URL",
    "R2_BUCKET_ROUTES",
    "PUBLISH_PUBLIC_API_URL",
    "VERCEL_TOKEN",
    "VERCEL_TEAM_ID",
    // Step 3C: R2 bundles for save points. The gateway signs short-lived URLs; the sandbox never holds keys.
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_S3_API_ENDPOINT",
    "R2_BUCKET_WORKSPACES",
    "R2_BUCKET_NAME",
    // v5 model routing and spend controls. Without these the local gateway saw no Groq key, the default
    // Chat model and a fallback price ratio of 1, so Chat skipped Groq and went straight to Workers AI.
    "AI_MODEL_CHAT",
    "AI_MODEL_CHAT_FALLBACKS",
    "AI_BUILDER_POOL",
    "AI_CHAT_POOL",
    "MODEL_FALLBACK_MAX_PRICE_RATIO",
    "SELTRA_CHAT_CONTEXT_WINDOW",
    "SELTRA_CHAT_MAX_OUTPUT_TOKENS",
    "CHAT_MAX_REQUESTS_PER_MINUTE",
    "CHAT_MAX_REQUESTS_PER_DAY",
    "GROQ_API_KEY",
    "GROQ_BASE_URL",
    "GROQ_TIER",
    "GEMINI_API_KEY",
    "GEMINI_BASE_URL",
    "GEMINI_TIER",
    "OPENROUTER_API_KEY",
    "OPENROUTER_BASE_URL",
    "WORKERS_AI_MONTHLY_BUDGET_USD",
    "GROQ_MONTHLY_BUDGET_USD",
    "PROVIDER_BUDGET_ALERT_RATIOS",
    "SPEND_ALERT_WEBHOOK_URL",
    "MODEL_PRICE_OVERRIDES",
    "PREVIEW_TOKEN_TTL",
    "PREVIEW_SESSION_TTL_SECONDS",
    // Capacity and limits. Core reads these from its config, so a value set on the host is ignored unless
    // it is listed here.
    "MODEL_GLOBAL_MAX_CONCURRENT",
    "MODEL_QUEUE_MAX_WAIT_MS",
    "SELTRA_BUILDER_FALLBACK_MAX_OUTPUT_TOKENS",
    "UPLOAD_MAX_FILES_PER_DAY",
    "UPLOAD_MAX_MB_PER_DAY",
    // R2 writes go through the Cloudflare API first (R2_ACCOUNT_ID above), then fall back to S3.
    "R2_API_TOKEN",
    "R2_TOKEN",
  ]) {
    if (config[name]?.trim()) gatewayEnv[name] = config[name].trim();
  }
  const gatewayLog = fs.createWriteStream(path.join(logsDir, "gateway.log"), {
    flags: isWebDeployment ? "a" : "w",
  });
  logStreams.push(gatewayLog);
  gateway = spawn(process.execPath, [path.join(root, "server/dist/main.mjs")], {
    cwd: root,
    env: gatewayEnv,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  gateway.stdout.pipe(gatewayLog);
  gateway.stderr.pipe(gatewayLog);
  // A hosted deployment's disk is temporary and not visible to the host's log view: send the gateway's own
  // (already redacted, structured) log lines to stdout/stderr too, so publish, runtime and preview events are observable.
  if (isWebDeployment) {
    gateway.stdout.pipe(process.stdout, { end: false });
    gateway.stderr.pipe(process.stderr, { end: false });
  }
  await waitForHttp(
    `http://127.0.0.1:${gatewayPort}/healthz`,
    gateway,
    "Gateway",
    gatewayStartupTimeoutMs,
  );
  if (signalReceived) throw new Error("Startup interrupted.");
  console.log(`Seltra web is running at ${gatewayOrigin}`);
  console.log("Dev admin email: " + config.GATEWAY_ADMIN_EMAIL);

  const childExit = new Promise((resolve) => {
    runtime?.once("exit", (code) => resolve({ name: "Runtime", code }));
    gateway.once("exit", (code) => resolve({ name: "Gateway", code }));
  });
  const signalExit = new Promise((resolve) => {
    if (signalReceived) resolve({ name: "Signal", code: 0 });
    else {
      process.once("SIGINT", () => resolve({ name: "Signal", code: 0 }));
      process.once("SIGTERM", () => resolve({ name: "Signal", code: 0 }));
    }
  });
  const ended = await Promise.race([childExit, signalExit]);
  if (ended.name !== "Signal")
    console.error(ended.name + " exited unexpectedly.");
  await cleanup();
  if (ended.name !== "Signal" || ended.code !== 0) process.exitCode = 1;
} catch (error) {
  console.error(
    (error instanceof Error ? error.message : String(error)).replace(
      /(?:MODEL_API_KEY|GATEWAY_ADMIN_PASSWORD|FIGMA_ACCESS_TOKEN|CORE_TOKEN_SECRET|CORE_SERVICE_SECRET|GATEWAY_JWT_SECRET|RUNTIME_RPC_SECRET|WORKSPACE_MODEL_TOKEN)=[^\s]+/g,
      "secret=[redacted]",
    ),
  );
  await new Promise((resolve) => setTimeout(resolve, 500)); // let log streams flush
  for (const name of ["runtime.log", "gateway.log"]) {
    try {
      const text = fs.readFileSync(path.join(logsDir, name), "utf8");
      console.error(
        `--- last lines of ${name} ---\n` +
          text
            .split("\n")
            .slice(-60)
            .join("\n")
            .replace(
              /(?:MODEL_API_KEY|GATEWAY_ADMIN_PASSWORD|WEB_SEARCH_API_KEY|FIGMA_ACCESS_TOKEN|CORE_TOKEN_SECRET|CORE_SERVICE_SECRET|GATEWAY_JWT_SECRET|RUNTIME_RPC_SECRET|WORKSPACE_MODEL_TOKEN)[=:]\s*\S+/g,
              "secret=[redacted]",
            ),
      );
    } catch {
      /* log may not exist yet */
    }
  }
  await cleanup();
  process.exitCode = 1;
} finally {
  process.off("SIGINT", onSignal);
  process.off("SIGTERM", onSignal);
}
