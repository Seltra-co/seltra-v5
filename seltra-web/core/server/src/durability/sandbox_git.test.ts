import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  SandboxGitError,
  authArgs,
  redact,
  restoreSource,
  saveSource,
  type ExecResult,
  type SandboxRun,
} from "./sandbox_git.js";

const exec = promisify(execFile);
const TOKEN = "ghs_SuperSecretToken123";
const REPO = "acme/seltra-abc-app1";
const AUTHOR = { name: "Seltra", email: "bot@seltra.example" };

let root: string;
let bare: string;

/**
 * Runs the exact argv the sandbox would run, but against a temp directory: every "/workspace" is
 * mapped into it (in paths and inside shell scripts), and the GitHub URL is redirected to a local
 * bare repository, so the real git commands (init, add, write-tree, commit-tree, push, ls-remote,
 * fetch, clone, checkout) are exercised end to end.
 */
function localRun(overrides: { failOn?: (argv: string[]) => ExecResult | undefined } = {}): SandboxRun {
  const rootPosix = () => root.replace(/\\/g, "/");
  const toLocal = (value: string) => value.split("/workspace").join(rootPosix() + "/workspace");
  return async (argv, cwd): Promise<ExecResult> => {
    const forced = overrides.failOn?.(argv);
    if (forced) return forced;
    try {
      const { stdout, stderr } = await exec(argv[0], argv.slice(1).map(toLocal), {
        cwd: toLocal(cwd),
        env: {
          ...process.env,
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: `url.${bare.replace(/\\/g, "/")}.insteadOf`,
          GIT_CONFIG_VALUE_0: `https://github.com/${REPO}.git`,
          GIT_TERMINAL_PROMPT: "0",
        },
        maxBuffer: 8 * 1024 * 1024,
      });
      return { exitCode: 0, stdout, stderr };
    } catch (error) {
      const e = error as { code?: number; stdout?: string; stderr?: string };
      return {
        exitCode: typeof e.code === "number" ? e.code : 1,
        stdout: e.stdout ?? "",
        stderr: e.stderr ?? "",
      };
    }
  };
}

const appDir = (name = "demo") => `/workspace/apps/${name}`;
const hostPath = (p: string) => path.join(root, p);

function writeApp(name: string, files: Record<string, string>) {
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(hostPath(appDir(name)), file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

async function git(cwd: string, ...args: string[]) {
  return (await exec("git", args, { cwd })).stdout.trim();
}

/** Mimics what the runtime does on its own: initialise the app repo and commit everything. */
async function runtimeCommit(name: string, message = "runtime auto-commit") {
  const dir = hostPath(appDir(name));
  await git(dir, "init", "-b", "main");
  await git(dir, "add", "-A");
  await git(dir, "-c", "user.name=rt", "-c", "user.email=rt@b.c", "commit", "-m", message);
}

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "seltra-durability-"));
  bare = path.join(root, "remote.git");
  mkdirSync(hostPath("/workspace/apps"), { recursive: true });
  mkdirSync(hostPath("/workspace/tmp"), { recursive: true });
  await exec("git", ["init", "--bare", "-b", "main", bare]);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const input = (name = "demo", over: Record<string, unknown> = {}) => ({
  appDir: appDir(name),
  repoFullName: REPO,
  branch: "main",
  token: TOKEN,
  author: AUTHOR,
  message: "Seltra save point",
  ...over,
});

const remoteFiles = async () => (await git(bare, "ls-tree", "-r", "--name-only", "main")).split("\n");

describe("saveSource", () => {
  it("saves the working tree as a commit on the remote and verifies it", async () => {
    writeApp("demo", { "package.json": '{"name":"demo"}', "src/App.tsx": "export {}" });
    const result = await saveSource(localRun(), input());
    expect(result.changed).toBe(true);
    expect(await git(bare, "rev-parse", "refs/heads/main")).toBe(result.sha);
    expect(await git(bare, "rev-list", "--count", "main")).toBe("1");
    expect(await remoteFiles()).toEqual(expect.arrayContaining(["package.json", "src/App.tsx"]));
    // The save is recorded locally without touching the runtime's own branch.
    expect(await git(hostPath(appDir()), "rev-parse", "refs/seltra/saved")).toBe(result.sha);
  });

  it("is idempotent: a second save with no changes pushes nothing and reports unchanged", async () => {
    writeApp("demo", { "package.json": "{}" });
    const first = await saveSource(localRun(), input());
    const second = await saveSource(localRun(), input());
    expect(second.changed).toBe(false);
    expect(second.sha).toBe(first.sha);
    expect(await git(bare, "rev-list", "--count", "main")).toBe("1");
  });

  it("chains saves as fast-forwards: each change is a child of the previous save", async () => {
    writeApp("demo", { "v.txt": "one" });
    const first = await saveSource(localRun(), input());
    writeApp("demo", { "v.txt": "two" });
    const second = await saveSource(localRun(), input());
    expect(second.sha).not.toBe(first.sha);
    expect(await git(bare, "rev-parse", `${second.sha}^`)).toBe(first.sha);
    expect(await git(bare, "rev-list", "--count", "main")).toBe("2");
  });

  it("never pushes node_modules, .env or key files, and keeps .env.example", async () => {
    writeApp("demo", {
      "package.json": "{}",
      "node_modules/x/index.js": "x",
      ".env": "SECRET=1",
      ".env.local": "SECRET=2",
      "server.pem": "KEY",
      "credentials.json": "{}",
      ".env.example": "SECRET=",
    });
    await saveSource(localRun(), input());
    const files = await remoteFiles();
    expect(files).toContain("package.json");
    expect(files).toContain(".env.example");
    for (const hidden of [".env", ".env.local", "server.pem", "credentials.json"])
      expect(files).not.toContain(hidden);
    expect(files.some((f) => f.startsWith("node_modules/"))).toBe(false);
  });

  it("never pushes the runtime's local history, so a secret it committed earlier cannot leak", async () => {
    // This is what the live check hit: the runtime's own auto-commit captured a .env.
    writeApp("demo", { "package.json": "{}", ".env": "TOP_SECRET=hunter2", "src/a.ts": "export {}" });
    await runtimeCommit("demo", "runtime committed a secret");
    const result = await saveSource(localRun(), input());
    expect(await remoteFiles()).not.toContain(".env");
    // Neither the file nor the runtime's commit exists anywhere on the remote.
    expect(await git(bare, "log", "--all", "--format=%H", "--", ".env")).toBe("");
    expect(await git(bare, "rev-list", "--count", "main")).toBe("1");
    expect((await git(bare, "grep", "-c", "hunter2", result.sha).catch(() => "none")) || "none").toBe("none");
    // The runtime's own repository is left exactly as it was.
    expect(await git(hostPath(appDir()), "log", "--format=%s", "main")).toBe("runtime committed a secret");
  });

  it("refuses to push a secret-looking file that survived the ignore rules", async () => {
    writeApp("demo", { "package.json": "{}" });
    await saveSource(localRun(), input());
    const before = await git(bare, "rev-parse", "main");
    // A file named like a key, force-added by overriding the ignore rules for this snapshot.
    writeApp("demo", { "src/id_rsa": "PRIVATE" });
    await expect(saveSource(localRun(), input())).rejects.toMatchObject({ code: "SECRET_FILE_TRACKED" });
    expect(await git(bare, "rev-parse", "main")).toBe(before);
  });

  it("puts a new save on top of a branch that moved, and never force-pushes", async () => {
    writeApp("demo", { "package.json": "{}" });
    await saveSource(localRun(), input());
    // Something else advances the remote branch.
    const other = path.join(root, "other");
    await exec("git", ["clone", bare, other]);
    writeFileSync(path.join(other, "other.txt"), "x");
    await git(other, "add", "-A");
    await git(other, "-c", "user.name=o", "-c", "user.email=o@b.c", "commit", "-m", "other");
    await git(other, "push", "origin", "HEAD:main");
    const moved = await git(bare, "rev-parse", "main");
    writeApp("demo", { "src/new.ts": "export {}" });
    const result = await saveSource(localRun(), input());
    // The sandbox is the source of truth for the tree; the other commit stays in the history.
    expect(await git(bare, "rev-parse", `${result.sha}^`)).toBe(moved);
    expect(await remoteFiles()).toContain("src/new.ts");
    expect(await git(bare, "rev-list", "--count", "main")).toBe("3");
  });

  it("leaves the remote untouched when the push fails", async () => {
    writeApp("demo", { "package.json": "{}" });
    const first = await saveSource(localRun(), input());
    writeApp("demo", { "x.txt": "change" });
    const run = localRun({
      failOn: (argv) =>
        argv.includes("push") ? { exitCode: 1, stdout: "", stderr: `fatal: rejected ${TOKEN}` } : undefined,
    });
    const error = (await saveSource(run, input()).catch((e) => e)) as SandboxGitError;
    expect(error.code).toBe("GITHUB_PUSH_FAILED");
    expect(error.message).not.toContain(TOKEN);
    expect(await git(bare, "rev-parse", "main")).toBe(first.sha);
  });

  it("rejects an app path outside /workspace/apps before running anything", async () => {
    let ran = 0;
    const run: SandboxRun = async () => {
      ran += 1;
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    for (const bad of ["/etc", "/workspace/userData", "/workspace/apps/../x", "/workspace/apps/a/b"])
      await expect(saveSource(run, input("x", { appDir: bad }))).rejects.toMatchObject({
        code: "APP_PATH_FORBIDDEN",
      });
    expect(ran).toBe(0);
  });

  it("keeps the token and its base64 form out of every error message", async () => {
    writeApp("demo", { "package.json": "{}" });
    const b64 = authArgs(TOKEN)[1];
    for (const failing of ["ls-remote", "push"]) {
      const run = localRun({
        failOn: (argv) =>
          argv.includes(failing)
            ? { exitCode: 1, stdout: "", stderr: `fatal: auth failed for ${TOKEN} ${b64}` }
            : undefined,
      });
      const error = (await saveSource(run, input()).catch((e) => e)) as SandboxGitError;
      expect(error.code).toBe("GITHUB_PUSH_FAILED");
      expect(error.message).not.toContain(TOKEN);
      expect(error.message).not.toContain(Buffer.from(`x-access-token:${TOKEN}`).toString("base64"));
    }
  });

  it("does not report success when GitHub does not report the commit", async () => {
    writeApp("demo", { "package.json": "{}" });
    let reads = 0;
    const run: SandboxRun = async (argv, cwd) => {
      if (argv.includes("ls-remote")) {
        reads += 1;
        // The first read (before the push) sees an empty remote; the verification read lies.
        return { exitCode: 0, stdout: reads > 1 ? "0".repeat(40) + "\trefs/heads/main\n" : "", stderr: "" };
      }
      return localRun()(argv, cwd);
    };
    await expect(saveSource(run, input())).rejects.toMatchObject({ code: "GITHUB_PUSH_UNVERIFIED" });
  });
});

describe("restoreSource", () => {
  it("restores exactly the saved revision into an empty sandbox", async () => {
    writeApp("demo", { "package.json": '{"name":"demo"}', "src/App.tsx": "export const a = 1" });
    const saved = await saveSource(localRun(), input());
    rmSync(hostPath(appDir()), { recursive: true, force: true });
    await restoreSource(localRun(), {
      repoFullName: REPO,
      sha: saved.sha,
      branch: "main",
      destination: appDir(),
      token: TOKEN,
    });
    expect(readFileSync(path.join(hostPath(appDir()), "src/App.tsx"), "utf8")).toBe("export const a = 1");
    expect(await git(hostPath(appDir()), "rev-parse", "HEAD")).toBe(saved.sha);
    // The token must not be stored in the restored repository's config.
    expect(readFileSync(path.join(hostPath(appDir()), ".git/config"), "utf8")).not.toContain(TOKEN);
  });

  it("restores an older save when asked for it", async () => {
    writeApp("demo", { "v.txt": "one" });
    const first = await saveSource(localRun(), input());
    writeApp("demo", { "v.txt": "two" });
    await saveSource(localRun(), input());
    rmSync(hostPath(appDir()), { recursive: true, force: true });
    await restoreSource(localRun(), { repoFullName: REPO, sha: first.sha, branch: "main", destination: appDir(), token: TOKEN });
    expect(readFileSync(path.join(hostPath(appDir()), "v.txt"), "utf8")).toBe("one");
  });

  it("a restored app can be saved again and continues the same chain", async () => {
    writeApp("demo", { "v.txt": "one" });
    const first = await saveSource(localRun(), input());
    rmSync(hostPath(appDir()), { recursive: true, force: true });
    await restoreSource(localRun(), { repoFullName: REPO, sha: first.sha, branch: "main", destination: appDir(), token: TOKEN });
    writeApp("demo", { "v.txt": "two" });
    const next = await saveSource(localRun(), input());
    expect(await git(bare, "rev-parse", `${next.sha}^`)).toBe(first.sha);
  });

  it("never overwrites a folder that already has files", async () => {
    writeApp("demo", { "package.json": "{}" });
    const saved = await saveSource(localRun(), input());
    await expect(
      restoreSource(localRun(), { repoFullName: REPO, sha: saved.sha, branch: "main", destination: appDir(), token: TOKEN }),
    ).rejects.toMatchObject({ code: "RESTORE_TARGET_EXISTS" });
  });

  it("rejects bad destinations and revisions without running commands", async () => {
    let ran = 0;
    const run: SandboxRun = async () => {
      ran += 1;
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const base = { repoFullName: REPO, branch: "main", token: TOKEN };
    await expect(restoreSource(run, { ...base, sha: "a".repeat(40), destination: "/etc/x" })).rejects.toMatchObject({ code: "APP_PATH_FORBIDDEN" });
    await expect(restoreSource(run, { ...base, sha: "not-a-sha", destination: appDir() })).rejects.toMatchObject({ code: "SHA_INVALID" });
    expect(ran).toBe(0);
  });
});

describe("helpers", () => {
  it("redacts the raw token and its base64 header form", () => {
    const b64 = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
    expect(redact(`a ${TOKEN} b ${b64} c`, [TOKEN])).toBe("a [redacted] b [redacted] c");
  });
  it("passes the token only as a one-shot config header", () => {
    const args = authArgs(TOKEN);
    expect(args[0]).toBe("-c");
    expect(args[1]).toMatch(/^http\.https:\/\/github\.com\/\.extraheader=AUTHORIZATION: basic /);
    expect(args.join(" ")).not.toContain(TOKEN);
  });
});
