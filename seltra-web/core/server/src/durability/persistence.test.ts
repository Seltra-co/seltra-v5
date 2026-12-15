import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GithubApp } from "./github_app.js";
import {
  Durability,
  type DurabilityBackend,
  type DurabilityTarget,
  type RepositoryInfo,
  type RuntimeApp,
} from "./persistence.js";
import { SandboxGitError, type SandboxRun } from "./sandbox_git.js";

// The git steps have their own tests against real git; here only the orchestration is under test.
const saveSourceMock = vi.fn();
const restoreSourceMock = vi.fn();
vi.mock("./sandbox_git.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("./sandbox_git.js")>();
  return {
    ...original,
    saveSource: (...args: unknown[]) => saveSourceMock(...args),
    restoreSource: (...args: unknown[]) => restoreSourceMock(...args),
  };
});

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const noRun: SandboxRun = async () => ({ exitCode: 0, stdout: "", stderr: "" });

beforeEach(() => {
  saveSourceMock.mockReset();
  restoreSourceMock.mockReset();
  restoreSourceMock.mockResolvedValue(undefined);
});

function fakeGithub() {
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
  } as unknown as GithubApp;
  return { github, calls };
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

function durability(github: GithubApp, api: DurabilityBackend, extra: Partial<ConstructorParameters<typeof Durability>[0]> = {}) {
  return new Durability({ github, runFor: () => noRun, backend: api, author, log: () => {}, ...extra });
}

describe("Durability.saveNow", () => {
  it("creates the private repo once, saves, and reports the verified sha to the Backend", async () => {
    const { github, calls } = fakeGithub();
    const { api, state } = backend();
    saveSourceMock.mockResolvedValue({ sha: SHA_A, changed: true });
    const outcome = await durability(github, api).saveNow(target([app1]));
    expect(outcome).toEqual([{ appId: 1, status: "saved", sha: SHA_A, repo: `acme/seltra-${KEY}-app1` }]);
    expect(state.saved).toHaveLength(1);
    expect(state.pushes).toEqual([
      { userId: "user-1", workspaceKey: KEY, coreAppId: 1, sha: SHA_A, kind: "COMPLETE" },
    ]);
    // A scoped token for just that repository is minted, used, and revoked.
    expect(calls).toContain(`token seltra-${KEY}-app1`);
    expect(calls.at(-1)).toBe("revoke");
    expect(saveSourceMock.mock.calls[0][1]).toMatchObject({
      appDir: "/workspace/apps/beeju-service-modern-project",
      repoFullName: `acme/seltra-${KEY}-app1`,
      branch: "main",
      token: "ghs_token",
    });
  });

  it("tells the Backend the app's name and folder, so an app the page never registered can still be saved", async () => {
    const { github } = fakeGithub();
    const { api } = backend();
    saveSourceMock.mockResolvedValue({ sha: SHA_A, changed: true });
    const nested: RuntimeApp = { id: 2, name: "Ribbon & Rind", path: "/workspace/apps/ribbon-rind" };
    await durability(github, api).saveNow(target([app1, nested]));
    expect(api.repositoryInfo).toHaveBeenCalledWith({ userId: "user-1", workspaceKey: KEY, coreAppId: 1, register: { name: "BeeJu Service", corePath: "beeju-service-modern-project" } });
    expect(api.repositoryInfo).toHaveBeenCalledWith({ userId: "user-1", workspaceKey: KEY, coreAppId: 2, register: { name: "Ribbon & Rind", corePath: "ribbon-rind" } });
  });

  it("reuses a known repo and skips the Backend report when nothing changed", async () => {
    const { github } = fakeGithub();
    const { api, state } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    saveSourceMock.mockResolvedValue({ sha: SHA_A, changed: false });
    const outcome = await durability(github, api).saveNow(target([app1]));
    expect(outcome[0].status).toBe("unchanged");
    expect(github.ensureRepo).not.toHaveBeenCalled();
    expect(state.pushes).toHaveLength(0);
  });

  it("reports an unchanged tree whose sha the Backend has not recorded yet", async () => {
    const { github } = fakeGithub();
    const { api, state } = backend({ githubRepoFullName: "acme/r", lastPushedSha: null });
    saveSourceMock.mockResolvedValue({ sha: SHA_A, changed: false });
    const outcome = await durability(github, api).saveNow(target([app1]));
    expect(outcome[0].status).toBe("saved");
    expect(state.pushes).toHaveLength(1);
  });

  it("does nothing for a workspace with no app yet", async () => {
    const { github } = fakeGithub();
    const { api } = backend();
    expect(await durability(github, api).saveNow(target([]))).toEqual([]);
    expect(saveSourceMock).not.toHaveBeenCalled();
    expect(github.installationToken).not.toHaveBeenCalled();
  });

  it("marks the save INTERRUPTED, never advances lastPushedSha, and still revokes the token on failure", async () => {
    const { github, calls } = fakeGithub();
    const { api, state } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    saveSourceMock.mockRejectedValue(new SandboxGitError("GITHUB_PUSH_FAILED", "push failed"));
    await expect(durability(github, api).saveNow(target([app1]))).rejects.toMatchObject({ code: "GITHUB_PUSH_FAILED" });
    expect(state.pushes).toEqual([
      { userId: "user-1", workspaceKey: KEY, coreAppId: 1, kind: "INTERRUPTED", error: "GITHUB_PUSH_FAILED" },
    ]);
    expect(calls.at(-1)).toBe("revoke");
  });

  it("does not let a failing Backend report hide the real save error", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r" });
    (api.pushResult as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("backend down"));
    saveSourceMock.mockRejectedValue(new SandboxGitError("GITHUB_PUSH_FAILED", "push failed"));
    await expect(durability(github, api).saveNow(target([app1]))).rejects.toMatchObject({ code: "GITHUB_PUSH_FAILED" });
  });

  it("never runs two saves of the same workspace at once (publish save + turn-end save)", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r" });
    let inFlight = 0;
    let maxInFlight = 0;
    saveSourceMock.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      return { sha: SHA_A, changed: true };
    });
    const d = durability(github, api);
    d.scheduleSave(target([app1]), 0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const [first, second] = await Promise.all([d.saveNow(target([app1])), d.saveNow(target([app1]))]);
    await d.idle();
    expect(first[0].sha).toBe(SHA_A);
    expect(second[0].sha).toBe(SHA_A);
    expect(saveSourceMock).toHaveBeenCalledTimes(3);
    expect(maxInFlight).toBe(1);
  });

  it("a failed save does not block the next one", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r" });
    saveSourceMock.mockRejectedValueOnce(new SandboxGitError("GITHUB_PUSH_FAILED", "push failed")).mockResolvedValue({ sha: SHA_B, changed: true });
    const d = durability(github, api);
    const failed = d.saveNow(target([app1]));
    const next = d.saveNow(target([app1]));
    await expect(failed).rejects.toMatchObject({ code: "GITHUB_PUSH_FAILED" });
    expect((await next)[0].sha).toBe(SHA_B);
  });
});

describe("Durability.scheduleSave", () => {
  it("coalesces a burst of turn-end events into one save", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    saveSourceMock.mockResolvedValue({ sha: SHA_A, changed: false });
    const t = target([app1]);
    const d = durability(github, api);
    for (let i = 0; i < 5; i += 1) d.scheduleSave(t, 20);
    await d.idle();
    expect(t.listApps).toHaveBeenCalledTimes(1);
  });

  it("runs one more save when a turn ends while a save is running, never two at once", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    saveSourceMock.mockResolvedValue({ sha: SHA_A, changed: false });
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
    const d = durability(github, api);
    d.scheduleSave(t, 5);
    await new Promise((resolve) => setTimeout(resolve, 30)); // the first save is now running
    d.scheduleSave(t, 5);
    await d.idle();
    expect(calls).toBe(2);
    expect(peak).toBe(1);
  });

  it("retries a transient failure a bounded number of times, then stops", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    saveSourceMock.mockRejectedValue(new SandboxGitError("GITHUB_PUSH_FAILED", "push failed"));
    const sleeps: number[] = [];
    const logs: Array<Record<string, unknown>> = [];
    const d = durability(github, api, {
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

  it("recovers when a retry succeeds", async () => {
    const { github } = fakeGithub();
    const { api, state } = backend({ githubRepoFullName: "acme/r", lastPushedSha: SHA_A });
    saveSourceMock
      .mockRejectedValueOnce(new SandboxGitError("GITHUB_PUSH_FAILED", "blip"))
      .mockResolvedValue({ sha: SHA_B, changed: true });
    const sleeps: number[] = [];
    const d = durability(github, api, { sleep: async (ms) => void sleeps.push(ms) });
    d.scheduleSave(target([app1]), 0);
    await d.idle();
    expect(sleeps).toEqual([10_000]);
    expect(state.pushes.at(-1)).toMatchObject({ sha: SHA_B, kind: "COMPLETE" });
  });

  it("does not retry a failure that retrying cannot fix", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ githubRepoFullName: "acme/r" });
    saveSourceMock.mockRejectedValue(new SandboxGitError("SECRET_FILE_TRACKED", "secret"));
    const sleeps: number[] = [];
    const d = durability(github, api, { sleep: async (ms) => void sleeps.push(ms) });
    d.scheduleSave(target([app1]), 0);
    await d.idle();
    expect(sleeps).toEqual([]);
    expect(saveSourceMock).toHaveBeenCalledTimes(1);
  });
});

describe("Durability.restoreIfNeeded", () => {
  const saved = { githubRepoFullName: "acme/seltra-r", lastPushedSha: SHA_A };

  it("leaves a sandbox that already has an app alone", async () => {
    const { github } = fakeGithub();
    const { api } = backend(saved);
    expect(await durability(github, api).restoreIfNeeded(target([app1]))).toBe("skipped");
    expect(api.repositoryInfo).not.toHaveBeenCalled();
    expect(restoreSourceMock).not.toHaveBeenCalled();
  });

  it("treats a project that was never saved as nothing to restore, not an error", async () => {
    const { github } = fakeGithub();
    const never = backend();
    expect(await durability(github, never.api).restoreIfNeeded(target([]))).toBe("nothing_saved");
    for (const status of [404, 403]) {
      const missing: DurabilityBackend = {
        ...never.api,
        repositoryInfo: vi.fn(async () => {
          throw Object.assign(new Error("nf"), { status });
        }),
      };
      expect(await durability(github, missing).restoreIfNeeded(target([]))).toBe("nothing_saved");
    }
    expect(restoreSourceMock).not.toHaveBeenCalled();
  });

  it("surfaces a real Backend failure instead of silently skipping the restore", async () => {
    const { github } = fakeGithub();
    const broken: DurabilityBackend = {
      ...backend().api,
      repositoryInfo: vi.fn(async () => {
        throw Object.assign(new Error("backend down"), { status: 503 });
      }),
    };
    await expect(durability(github, broken).restoreIfNeeded(target([]))).rejects.toThrow("backend down");
  });

  it("restores the saved revision, registers the app and revokes the token", async () => {
    const { github, calls } = fakeGithub();
    const { api } = backend(saved);
    const t = target([]);
    expect(await durability(github, api).restoreIfNeeded(t)).toBe("restored");
    expect(restoreSourceMock.mock.calls[0][1]).toEqual({
      repoFullName: "acme/seltra-r",
      sha: SHA_A,
      branch: "main",
      destination: "/workspace/apps/beeju-service-modern-project",
      token: "ghs_token",
    });
    expect(t.registerApp).toHaveBeenCalledWith({
      path: "/workspace/apps/beeju-service-modern-project",
      name: "BeeJu Service",
    });
    expect(calls.at(-1)).toBe("revoke");
  });

  it("revokes the token and does not register anything when the restore fails", async () => {
    const { github, calls } = fakeGithub();
    const { api } = backend(saved);
    restoreSourceMock.mockRejectedValue(new SandboxGitError("WORKSPACE_RESTORE_FAILED", "clone failed"));
    const t = target([]);
    await expect(durability(github, api).restoreIfNeeded(t)).rejects.toMatchObject({ code: "WORKSPACE_RESTORE_FAILED" });
    expect(t.registerApp).not.toHaveBeenCalled();
    expect(calls.at(-1)).toBe("revoke");
  });

  it("falls back to a safe folder name when the saved path is unusable", async () => {
    const { github } = fakeGithub();
    const { api } = backend({ ...saved, corePath: "../../etc" });
    const t = target([]);
    await durability(github, api).restoreIfNeeded(t);
    expect(t.registerApp).toHaveBeenCalledWith({ path: "/workspace/apps/beeju-service", name: "BeeJu Service" });
    expect(restoreSourceMock.mock.calls[0][1]).toMatchObject({ destination: "/workspace/apps/beeju-service" });
  });
});

describe("Durability onSaved (last-good preview hook)", () => {
  it("reports each saved app's revision after the save, and only after it succeeded", async () => {
    const { github } = fakeGithub();
    const { api } = backend();
    saveSourceMock.mockResolvedValue({ sha: SHA_A, changed: true });
    const onSaved = vi.fn();
    await durability(github, api, { onSaved }).saveNow(target([app1]));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0][1]).toEqual([expect.objectContaining({ appId: 1, sha: SHA_A, status: "saved", app: app1 })]);

    saveSourceMock.mockRejectedValue(new SandboxGitError("PUSH_FAILED", "push failed"));
    onSaved.mockClear();
    await expect(durability(github, api, { onSaved }).saveNow(target([app1]))).rejects.toThrow();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("never lets a failing hook fail the save", async () => {
    const { github } = fakeGithub();
    const { api } = backend();
    saveSourceMock.mockResolvedValue({ sha: SHA_B, changed: true });
    const outcome = await durability(github, api, { onSaved: () => { throw new Error("hook broke"); } }).saveNow(target([app1]));
    expect(outcome[0]).toMatchObject({ status: "saved", sha: SHA_B });
  });
});
