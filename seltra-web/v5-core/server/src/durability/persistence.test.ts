import { describe, expect, it, vi } from "vitest";
import { GithubApp } from "./github_app.js";
import {
  Durability,
  type DurabilityBackend,
  type DurabilityTarget,
  type RepositoryInfo,
  type RuntimeApp,
} from "./persistence.js";
import type { ExecResult, SandboxRun } from "./sandbox_git.js";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

function fakeGithub(overrides: Partial<Record<keyof GithubApp, unknown>> = {}) {
  const calls: string[] = [];
  const github = {
    repoName: (key: string, id: number) => `seltra-${key}-app${id}`,
    ensureRepo: vi.fn(async (name: string) => {
      calls.push(`ensureRepo ${name}`);
      return { id: "99", name, fullName: `acme/${name}`, visibility: "private" as const, defaultBranch: "main" };
    }),
    installationToken: vi.fn(async (repo?: string) => {
      calls.push(`token ${repo}`);
      return "ghs_token";
    }),
    revoke: vi.fn(async () => {
      calls.push("revoke");
    }),
    ...overrides,
  } as unknown as GithubApp;
  return { github, calls };
}

/** A sandbox where `git` answers like a repo with one pending change and a verifying remote. */
function fakeRun(sha: string, opts: { changed?: boolean; failPush?: boolean } = {}) {
  const ran: string[][] = [];
  const run: SandboxRun = async (argv): Promise<ExecResult> => {
    ran.push(argv);
    const joined = argv.join(" ");
    const out = (stdout = "", exitCode = 0): ExecResult => ({ exitCode, stdout, stderr: "" });
    if (joined.includes("--porcelain")) return out(opts.changed === false ? "" : " M a.txt\n");
    if (joined.includes("ls-files")) return out("package.json\n");
    if (joined.includes("rev-parse HEAD")) return out(sha + "\n");
    if (joined.includes(" push ")) return opts.failPush ? out("", 1) : out();
    if (joined.includes(" fetch ")) return out("", 1);
    if (joined.includes("ls-remote")) return out(`${sha}\trefs/heads/main\n`);
    return out();
  };
  return { run, ran };
}

function backend(info: Partial<RepositoryInfo> = {}) {
  const state = {
    info: {
      name: "BeeJu Service",
      coreAppId: 1,
      githubRepoFullName: null as string | null,
      githubDefaultBranch: "main",
      lastPushedSha: null as string | null,
      corePath: "beeju-service-modern-project",
      ...info,
    } as RepositoryInfo,
    saved: [] as unknown[],
    pushes: [] as Array<Record<string, unknown>>,
  };
  const api: DurabilityBackend = {
    repositoryInfo: vi.fn(async () => state.info),
    repositorySaved: vi.fn(async (input) => {
      state.saved.push(input);
    }),
    pushResult: vi.fn(async (input) => {
      state.pushes.push(input);
    }),
  };
  return { api, state };
}

const author = { name: "Seltra", email: "bot@seltra.example" };
const KEY = "0123456789ab";

function target(apps: RuntimeApp[], over: Partial<DurabilityTarget> = {}): DurabilityTarget {
  return {
    workspaceKey: KEY,
    userId: "user-1",
    listApps: vi.fn(async () => apps),
    registerApp: vi.fn(async () => ({ appId: 1 })),
    ...over,
  };
}

const app1: RuntimeApp = { id: 1, name: "BeeJu Service", path: "beeju-service-modern-project" };

describe("Durability.saveNow", () => {
  it("creates the private repo once, pushes, and reports the verified sha to the Backend", async () => {
    const { github, calls } = fakeGithub();
    const { api, state } = backend();
    const { run } = fakeRun(SHA_A);
    const d = new Durability({ github, runFor: () => run, backend: api, author, log: () => {} });
    const outcome = await d.saveNow(target([app1]));
    expect(outcome).toEqual([{ appId: 1, status: "saved", sha: SHA_A, repo: `acme/seltra-${KEY}-app1` }]);
    expect(state.saved).toHaveLength(1);
    expect(state.pushes).toEqual([
      { userId: "user-1", workspaceKey: KEY, coreAppId: 1, sha: SHA_A, kind: "COMPLETE" },
    ]);
    // A scoped token for just that repository is minted, used, and revoked.
    expect(calls).toContain(`token seltra-${KEY}-app1`);
    expect(calls.at(-1)).toBe("revoke");
  });

  it("reuses a known repo and skips the Backend report when nothing changed", async () => {
    const { github } = fakeGithub();
    const { api, state } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    const { run } = fakeRun(SHA_A, { changed: false });
    const d = new Durability({ github, runFor: () => run, backend: api, author, log: () => {} });
    const outcome = await d.saveNow(target([app1]));
    expect(outcome[0].status).toBe("unchanged");
    expect(github.ensureRepo).not.toHaveBeenCalled();
    expect(state.pushes).toHaveLength(0);
  });

  it("does nothing for a workspace with no app yet", async () => {
    const { github } = fakeGithub();
    const { api } = backend();
    const { run, ran } = fakeRun(SHA_A);
    const d = new Durability({ github, runFor: () => run, backend: api, author, log: () => {} });
    expect(await d.saveNow(target([]))).toEqual([]);
    expect(ran).toHaveLength(0);
    expect(github.installationToken).not.toHaveBeenCalled();
  });

  it("marks the save INTERRUPTED, never advances lastPushedSha, and still revokes the token on failure", async () => {
    const { github, calls } = fakeGithub();
    const { api, state } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    const { run } = fakeRun(SHA_B, { failPush: true });
    const d = new Durability({ github, runFor: () => run, backend: api, author, log: () => {} });
    await expect(d.saveNow(target([app1]))).rejects.toMatchObject({ code: "GITHUB_PUSH_FAILED" });
    expect(state.pushes).toEqual([
      { userId: "user-1", workspaceKey: KEY, coreAppId: 1, kind: "INTERRUPTED", error: "GITHUB_PUSH_FAILED" },
    ]);
    expect(calls.at(-1)).toBe("revoke");
  });
});

describe("Durability.scheduleSave", () => {
  it("coalesces a burst of turn-end events into one save", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    const { run } = fakeRun(SHA_A, { changed: false });
    const t = target([app1]);
    const d = new Durability({ github, runFor: () => run, backend: api, author, log: () => {} });
    for (let i = 0; i < 5; i += 1) d.scheduleSave(t, 20);
    await d.idle();
    expect(t.listApps).toHaveBeenCalledTimes(1);
  });

  it("runs one more save when a turn ends while a save is running, never two at once", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    const { run } = fakeRun(SHA_A, { changed: false });
    let concurrent = 0;
    let peak = 0;
    let calls = 0;
    const t = target([app1], {
      listApps: vi.fn(async () => {
        calls += 1;
        concurrent += 1;
        peak = Math.max(peak, concurrent);
        await new Promise((resolve) => setTimeout(resolve, 60));
        concurrent -= 1;
        return [app1];
      }),
    });
    const d = new Durability({ github, runFor: () => run, backend: api, author, log: () => {} });
    d.scheduleSave(t, 5);
    await new Promise((resolve) => setTimeout(resolve, 30)); // first save is now running
    d.scheduleSave(t, 5);
    await d.idle();
    expect(calls).toBe(2);
    expect(peak).toBe(1);
  });

  it("retries a transient failure a bounded number of times, then stops", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    const { run } = fakeRun(SHA_B, { failPush: true });
    const sleeps: number[] = [];
    const logs: Array<Record<string, unknown>> = [];
    const d = new Durability({
      github,
      runFor: () => run,
      backend: api,
      author,
      log: (r) => logs.push(r),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    d.scheduleSave(target([app1]), 0);
    await d.idle();
    expect(sleeps).toEqual([10_000, 30_000, 90_000]);
    expect(logs.filter((l) => l.event === "durability_save_failed")).toHaveLength(4);
  });

  it("does not retry a failure that retrying cannot fix", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r" });
    const run: SandboxRun = async (argv) => {
      const joined = argv.join(" ");
      if (joined.includes("ls-files")) return { exitCode: 0, stdout: ".env\n", stderr: "" };
      if (joined.includes("--porcelain")) return { exitCode: 0, stdout: "", stderr: "" };
      return { exitCode: 0, stdout: SHA_A + "\n", stderr: "" };
    };
    const sleeps: number[] = [];
    const d = new Durability({
      github,
      runFor: () => run,
      backend: api,
      author,
      log: () => {},
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    d.scheduleSave(target([app1]), 0);
    await d.idle();
    expect(sleeps).toEqual([]);
  });
});

describe("Durability.restoreIfNeeded", () => {
  const saved = { githubRepoFullName: "acme/seltra-r", lastPushedSha: SHA_A };

  it("leaves a sandbox that already has an app alone", async () => {
    const { github } = fakeGithub();
    const { api } = backend(saved);
    const d = new Durability({ github, runFor: () => fakeRun(SHA_A).run, backend: api, author, log: () => {} });
    expect(await d.restoreIfNeeded(target([app1]))).toBe("skipped");
    expect(api.repositoryInfo).not.toHaveBeenCalled();
  });

  it("treats a project that was never saved as nothing to restore, not an error", async () => {
    const { github } = fakeGithub();
    const never = backend();
    const d1 = new Durability({ github, runFor: () => fakeRun(SHA_A).run, backend: never.api, author, log: () => {} });
    expect(await d1.restoreIfNeeded(target([]))).toBe("nothing_saved");
    const missing: DurabilityBackend = {
      ...never.api,
      repositoryInfo: vi.fn(async () => {
        throw Object.assign(new Error("nf"), { status: 404 });
      }),
    };
    const d2 = new Durability({ github, runFor: () => fakeRun(SHA_A).run, backend: missing, author, log: () => {} });
    expect(await d2.restoreIfNeeded(target([]))).toBe("nothing_saved");
  });

  it("clones the saved revision, registers the app and revokes the token", async () => {
    const { github, calls } = fakeGithub();
    const { api } = backend(saved);
    const ran: string[][] = [];
    const run: SandboxRun = async (argv) => {
      ran.push(argv);
      const joined = argv.join(" ");
      if (joined.includes("rev-parse HEAD")) return { exitCode: 0, stdout: SHA_A + "\n", stderr: "" };
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const t = target([]);
    const d = new Durability({ github, runFor: () => run, backend: api, author, log: () => {} });
    expect(await d.restoreIfNeeded(t)).toBe("restored");
    expect(t.registerApp).toHaveBeenCalledWith({
      path: "/workspace/apps/beeju-service-modern-project",
      name: "BeeJu Service",
    });
    expect(ran.some((argv) => argv.includes("clone"))).toBe(true);
    expect(ran.some((argv) => argv.includes("checkout") && argv.includes(SHA_A))).toBe(true);
    expect(calls.at(-1)).toBe("revoke");
  });

  it("falls back to a safe folder name when the saved path is unusable", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ ...saved, corePath: "../../etc" });
    const ran: string[][] = [];
    const run: SandboxRun = async (argv) => {
      ran.push(argv);
      return argv.join(" ").includes("rev-parse HEAD")
        ? { exitCode: 0, stdout: SHA_A + "\n", stderr: "" }
        : { exitCode: 0, stdout: "", stderr: "" };
    };
    const t = target([]);
    const d = new Durability({ github, runFor: () => run, backend: api, author, log: () => {} });
    await d.restoreIfNeeded(t);
    expect(t.registerApp).toHaveBeenCalledWith({ path: "/workspace/apps/beeju-service", name: "BeeJu Service" });
  });
});
