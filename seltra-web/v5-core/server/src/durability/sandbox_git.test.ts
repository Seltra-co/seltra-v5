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
 * Runs the exact argv the sandbox would run, but against a temp directory: /workspace is mapped
 * into it, and the GitHub URL is redirected to a local bare repository, so the real git commands
 * (init, add, commit, push, ls-remote, clone, checkout) are exercised end to end.
 */
function localRun(): SandboxRun {
  const toLocal = (value: string) =>
    value === "/workspace" || value.startsWith("/workspace/")
      ? path.join(root, value)
      : value;
  return async (argv, cwd): Promise<ExecResult> => {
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

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "seltra-durability-"));
  bare = path.join(root, "remote.git");
  mkdirSync(hostPath("/workspace/apps"), { recursive: true });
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

describe("saveSource", () => {
  it("commits, pushes to the remote and verifies the remote revision", async () => {
    writeApp("demo", { "package.json": '{"name":"demo"}', "src/App.tsx": "export {}" });
    const result = await saveSource(localRun(), input());
    expect(result.changed).toBe(true);
    expect(await git(bare, "rev-parse", "refs/heads/main")).toBe(result.sha);
    expect(await git(hostPath(appDir()), "rev-parse", "HEAD")).toBe(result.sha);
  });

  it("is idempotent: a second save with no changes pushes nothing new", async () => {
    writeApp("demo", { "package.json": "{}" });
    const first = await saveSource(localRun(), input());
    const second = await saveSource(localRun(), input());
    expect(second.changed).toBe(false);
    expect(second.sha).toBe(first.sha);
  });

  it("never pushes node_modules, .env or key files, and keeps .env.example", async () => {
    writeApp("demo", {
      "package.json": "{}",
      "node_modules/x/index.js": "x",
      ".env": "SECRET=1",
      ".env.local": "SECRET=2",
      "server.pem": "KEY",
      ".env.example": "SECRET=",
    });
    await saveSource(localRun(), input());
    const files = (await git(bare, "ls-tree", "-r", "--name-only", "main")).split("\n");
    expect(files).toContain("package.json");
    expect(files).toContain(".env.example");
    expect(files).not.toContain(".env");
    expect(files).not.toContain(".env.local");
    expect(files).not.toContain("server.pem");
    expect(files.some((f) => f.startsWith("node_modules/"))).toBe(false);
  });

  it("refuses to push when a secret-looking file was force-committed", async () => {
    writeApp("demo", { "package.json": "{}" });
    await saveSource(localRun(), input());
    writeApp("demo", { "id_rsa": "PRIVATE" });
    await git(hostPath(appDir()), "add", "-f", "id_rsa");
    await git(hostPath(appDir()), "-c", "user.name=a", "-c", "user.email=a@b.c", "commit", "-m", "oops");
    const before = await git(bare, "rev-parse", "main");
    await expect(saveSource(localRun(), input())).rejects.toMatchObject({ code: "SECRET_FILE_TRACKED" });
    expect(await git(bare, "rev-parse", "main")).toBe(before);
  });

  it("rebases onto a branch that moved, and never force-pushes", async () => {
    writeApp("demo", { "package.json": "{}" });
    await saveSource(localRun(), input());
    // Someone else advances the remote branch.
    const other = path.join(root, "other");
    await exec("git", ["clone", bare, other]);
    writeFileSync(path.join(other, "other.txt"), "x");
    await git(other, "add", "-A");
    await git(other, "-c", "user.name=o", "-c", "user.email=o@b.c", "commit", "-m", "other");
    await git(other, "push", "origin", "HEAD:main");
    writeApp("demo", { "src/new.ts": "export {}" });
    const result = await saveSource(localRun(), input());
    const files = (await git(bare, "ls-tree", "-r", "--name-only", "main")).split("\n");
    expect(files).toContain("other.txt");
    expect(files).toContain("src/new.ts");
    expect(await git(bare, "rev-parse", "main")).toBe(result.sha);
  });

  it("reports SOURCE_DIVERGED when the rebase conflicts and leaves the remote untouched", async () => {
    writeApp("demo", { "a.txt": "base" });
    await saveSource(localRun(), input());
    const other = path.join(root, "other");
    await exec("git", ["clone", bare, other]);
    writeFileSync(path.join(other, "a.txt"), "theirs");
    await git(other, "add", "-A");
    await git(other, "-c", "user.name=o", "-c", "user.email=o@b.c", "commit", "-m", "theirs");
    await git(other, "push", "origin", "HEAD:main");
    const remoteBefore = await git(bare, "rev-parse", "main");
    writeApp("demo", { "a.txt": "ours" });
    await expect(saveSource(localRun(), input())).rejects.toMatchObject({ code: "SOURCE_DIVERGED" });
    expect(await git(bare, "rev-parse", "main")).toBe(remoteBefore);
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

  it("keeps the token out of every error message", async () => {
    writeApp("demo", { "package.json": "{}" });
    const run: SandboxRun = async (argv) => {
      const joined = argv.join(" ");
      if (joined.includes("push") || joined.includes("fetch"))
        return { exitCode: 1, stdout: "", stderr: `fatal: auth failed for ${TOKEN} ${authArgs(TOKEN)[1]}` };
      return localRun()(argv, appDir());
    };
    const error = (await saveSource(run, input()).catch((e) => e)) as SandboxGitError;
    expect(error.code).toBe("GITHUB_PUSH_FAILED");
    expect(error.message).not.toContain(TOKEN);
    expect(error.message).not.toContain(Buffer.from(`x-access-token:${TOKEN}`).toString("base64"));
  });

  it("does not report success when GitHub does not report the commit", async () => {
    writeApp("demo", { "package.json": "{}" });
    const run: SandboxRun = async (argv, cwd) => {
      if (argv.includes("ls-remote")) return { exitCode: 0, stdout: "0".repeat(40) + "\trefs/heads/main\n", stderr: "" };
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

  it("restores an older revision when asked for it", async () => {
    writeApp("demo", { "v.txt": "one" });
    const first = await saveSource(localRun(), input());
    writeApp("demo", { "v.txt": "two" });
    await saveSource(localRun(), input());
    rmSync(hostPath(appDir()), { recursive: true, force: true });
    await restoreSource(localRun(), { repoFullName: REPO, sha: first.sha, branch: "main", destination: appDir(), token: TOKEN });
    expect(readFileSync(path.join(hostPath(appDir()), "v.txt"), "utf8")).toBe("one");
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
