import type { GithubApp } from "./github_app.js";
import { restoreSnapshot, saveSnapshot, type SnapshotDeps } from "./snapshot.js";
import {
  SandboxGitError,
  restoreSource,
  saveSource,
  type SandboxRun,
} from "./sandbox_git.js";

export type RuntimeApp = { id: number; name: string; path: string };

export type RepositoryInfo = {
  name: string;
  coreAppId: number;
  githubRepoFullName: string | null;
  githubDefaultBranch: string;
  lastPushedSha: string | null;
  corePath?: string | null;
};

/** Sent with a save so the Backend records an app the page never registered (it dropped mid-build). */
export type RegisterApp = { name: string; corePath?: string };

export type DurabilityBackend = {
  repositoryInfo(input: {
    userId: string;
    workspaceKey: string;
    coreAppId: number;
    register?: RegisterApp;
  }): Promise<RepositoryInfo>;
  repositorySaved(input: {
    userId: string;
    workspaceKey: string;
    coreAppId: number;
    githubRepoId: string;
    githubRepoFullName: string;
    githubRepoVisibility: "private";
    githubDefaultBranch: string;
  }): Promise<void>;
  pushResult(input: {
    userId: string;
    workspaceKey: string;
    coreAppId: number;
    sha?: string;
    kind: "COMPLETE" | "INTERRUPTED";
    error?: string;
  }): Promise<void>;
};

export type DurabilityTarget = {
  workspaceKey: string;
  userId: string;
  listApps: () => Promise<RuntimeApp[]>;
  registerApp: (input: { path: string; name: string }) => Promise<{ appId: number }>;
};

export type DurabilityDeps = {
  github: GithubApp;
  runFor: (workspaceKey: string) => SandboxRun;
  backend: DurabilityBackend;
  author: { name: string; email: string };
  log?: (record: Record<string, unknown>) => void;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Step 3C: R2 bundle + Neon journal. Absent when R2 is not configured; GitHub durability still works. */
  snapshot?: Omit<SnapshotDeps, "runFor" | "log">;
  /**
   * Called (never awaited, never allowed to fail the save) after a save of the workspace completed, with each app's
   * saved revision. Used to build the last-known-good preview of exactly that revision.
   */
  onSaved?: (target: DurabilityTarget, saved: Array<SaveOutcome & { app: RuntimeApp }>) => void;
};

export type SaveOutcome = {
  appId: number;
  status: "saved" | "unchanged";
  sha: string;
  repo: string;
};

const NON_RETRYABLE = new Set([
  "SECRET_FILE_TRACKED",
  "SOURCE_DIVERGED",
  "GITHUB_REPOSITORY_NOT_PRIVATE",
  "GITHUB_REPOSITORY_NAME_INVALID",
  "APP_PATH_FORBIDDEN",
  "BRANCH_INVALID",
]);
const RETRY_DELAYS_MS = [10_000, 30_000, 90_000];
const FOLDER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;

function code(error: unknown): string {
  return typeof (error as { code?: unknown })?.code === "string"
    ? (error as { code: string }).code
    : "SAVE_FAILED";
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/**
 * Build once, keep it durable. Saves the generated app to a private GitHub repository from inside
 * the sandbox, and restores it into a fresh sandbox, with no model call in either direction.
 * Event driven: nothing here runs on a timer except the one debounce and the bounded retry of a
 * failed save.
 */
export class Durability {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly rerun = new Set<string>();
  // One save at a time per workspace, whoever asks (turn-end debounce, publish, preview restore). Two saves of the
  // same workspace racing each other made the loser's journal step fail, and its INTERRUPTED report then overwrote
  // the winner's success: the app showed "Needs attention" although its source and snapshot were saved.
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly deps: DurabilityDeps) {
    this.sleep =
      deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private log(record: Record<string, unknown>): void {
    (this.deps.log ?? ((r) => console.info(JSON.stringify(r))))(record);
  }

  /**
   * Called when a build turn ends. Coalesces bursts (several turn-end events close together become
   * one save) and never runs two saves for the same workspace at once.
   */
  scheduleSave(target: DurabilityTarget, debounceMs = 5_000): void {
    const key = target.workspaceKey;
    const existing = this.timers.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.timers.delete(key);
      if (this.running.has(key)) {
        this.rerun.add(key);
        return;
      }
      this.start(target);
    }, debounceMs);
    timer.unref?.();
    this.timers.set(key, timer);
  }

  private start(target: DurabilityTarget): void {
    const key = target.workspaceKey;
    const job = this.exclusive(key, () => this.saveWithRetry(target))
      .catch(() => undefined)
      .finally(() => {
        this.running.delete(key);
        if (this.rerun.delete(key)) this.start(target);
      });
    this.running.set(key, job);
  }

  /** Test and shutdown hook: resolves when no save is pending or running. */
  async idle(): Promise<void> {
    while (this.timers.size || this.running.size || this.chains.size)
      await new Promise((resolve) => setTimeout(resolve, 5));
  }

  /** Runs `work` after every earlier save of this workspace has settled (success or failure). */
  private exclusive<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(key) ?? Promise.resolve();
    const result = previous.then(work, work);
    const tail = result.then(() => undefined, () => undefined);
    this.chains.set(key, tail);
    void tail.then(() => { if (this.chains.get(key) === tail) this.chains.delete(key); });
    return result;
  }

  private async saveWithRetry(target: DurabilityTarget): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.saveOnce(target);
        return;
      } catch (error) {
        const failure = code(error);
        const retry = !NON_RETRYABLE.has(failure) && attempt < RETRY_DELAYS_MS.length;
        this.log({
          event: "durability_save_failed",
          workspace: target.workspaceKey,
          code: failure,
          attempt: attempt + 1,
          willRetry: retry,
          message: error instanceof Error ? error.message.slice(0, 240) : "unknown",
        });
        if (!retry) throw error;
        await this.sleep(RETRY_DELAYS_MS[attempt]);
      }
    }
  }

  /** Saves now, after any save of the same workspace that is already running. */
  saveNow(target: DurabilityTarget): Promise<SaveOutcome[]> {
    return this.exclusive(target.workspaceKey, () => this.saveOnce(target));
  }

  private async saveOnce(target: DurabilityTarget): Promise<SaveOutcome[]> {
    const startedAt = Date.now();
    const apps = await target.listApps();
    const outcomes: SaveOutcome[] = [];
    const savedApps: Array<SaveOutcome & { app: RuntimeApp }> = [];
    for (const app of apps) {
      const common = {
        userId: target.userId,
        workspaceKey: target.workspaceKey,
        coreAppId: app.id,
      };
      const folder = app.path.split(/[\\/]/).filter(Boolean).at(-1);
      let info = await this.deps.backend.repositoryInfo({
        ...common,
        register: { name: app.name, ...(folder && FOLDER.test(folder) ? { corePath: folder } : {}) },
      });
      let fullName = info.githubRepoFullName;
      let branch = info.githubDefaultBranch || "main";
      if (!fullName) {
        const repo = await this.deps.github.ensureRepo(
          this.deps.github.repoName(target.workspaceKey, app.id),
        );
        await this.deps.backend.repositorySaved({
          ...common,
          githubRepoId: repo.id,
          githubRepoFullName: repo.fullName,
          githubRepoVisibility: "private",
          githubDefaultBranch: repo.defaultBranch,
        });
        fullName = repo.fullName;
        branch = repo.defaultBranch;
        info = { ...info, githubRepoFullName: fullName, githubDefaultBranch: branch };
      }
      const repoName = fullName.split("/")[1];
      const token = await this.deps.github.installationToken(repoName);
      try {
        const result = await saveSource(this.deps.runFor(target.workspaceKey), {
          appDir: `/workspace/apps/${app.path.replace(/^\/workspace\/apps\//, "")}`,
          repoFullName: fullName,
          branch,
          token,
          author: this.deps.author,
          message: `Seltra save point\n\nSeltra-App: ${app.id}`,
        });
        const unchanged = !result.changed && result.sha === info.lastPushedSha;
        if (!unchanged)
          await this.deps.backend.pushResult({ ...common, sha: result.sha, kind: "COMPLETE" });
        // The save point is only durable once R2 and the journal agree (3C). Idempotent per sha, so an
        // unchanged tree costs one journal call and a retry after a failure just finishes the work.
        if (this.deps.snapshot)
          await saveSnapshot(
            { ...this.deps.snapshot, runFor: this.deps.runFor, log: (record) => this.log(record) },
            {
              userId: target.userId,
              workspaceKey: target.workspaceKey,
              appId: app.id,
              appDir: `/workspace/apps/${app.path.replace(/^\/workspace\/apps\//, "")}`,
              appName: app.name,
              sha: result.sha,
            },
          );
        const outcome: SaveOutcome = {
          appId: app.id,
          status: unchanged ? "unchanged" : "saved",
          sha: result.sha,
          repo: fullName,
        };
        outcomes.push(outcome);
        savedApps.push({ ...outcome, app });
      } catch (error) {
        await this.deps.backend
          .pushResult({ ...common, kind: "INTERRUPTED", error: code(error) })
          .catch(() => undefined);
        throw error;
      } finally {
        await this.deps.github.revoke(token);
      }
    }
    this.log({
      event: "durability_save",
      workspace: target.workspaceKey,
      apps: outcomes.map((o) => ({ id: o.appId, status: o.status, sha: o.sha.slice(0, 12) })),
      durationMs: Date.now() - startedAt,
    });
    if (this.deps.onSaved && savedApps.length) {
      try {
        this.deps.onSaved(target, savedApps);
      } catch {
        /* the save itself succeeded; a follow-up hook never changes that */
      }
    }
    return outcomes;
  }

  private async restoreFromSnapshot(target: DurabilityTarget): Promise<"restored" | "nothing_saved"> {
    if (!this.deps.snapshot) return "nothing_saved";
    const restored = await restoreSnapshot(
      { ...this.deps.snapshot, runFor: this.deps.runFor, log: (record) => this.log(record) },
      { workspaceKey: target.workspaceKey },
    );
    if (!restored) return "nothing_saved";
    await target.registerApp({ path: restored.destination, name: restored.name });
    return "restored";
  }

  /**
   * Fills an empty sandbox from the saved repository. A sandbox that already has an app is left
   * alone, and a project that was never saved is not an error.
   */
  async restoreIfNeeded(
    target: DurabilityTarget,
    knownAppId = 1,
  ): Promise<"restored" | "skipped" | "nothing_saved"> {
    const startedAt = Date.now();
    const existing = await target.listApps();
    if (existing.length > 0) return "skipped";
    let info: RepositoryInfo;
    try {
      info = await this.deps.backend.repositoryInfo({
        userId: target.userId,
        workspaceKey: target.workspaceKey,
        coreAppId: knownAppId,
      });
    } catch (error) {
      const status = (error as { status?: unknown })?.status;
      if (status === 404 || status === 403) return "nothing_saved";
      throw error;
    }
    if (!info.githubRepoFullName || !info.lastPushedSha) return this.restoreFromSnapshot(target);
    const folder = [info.corePath, slug(info.name), `app-${info.coreAppId}`].find(
      (candidate): candidate is string => typeof candidate === "string" && FOLDER.test(candidate),
    )!;
    const destination = `/workspace/apps/${folder}`;
    const token = await this.deps.github.installationToken(
      info.githubRepoFullName.split("/")[1],
    );
    try {
      await restoreSource(this.deps.runFor(target.workspaceKey), {
        repoFullName: info.githubRepoFullName,
        sha: info.lastPushedSha,
        branch: info.githubDefaultBranch || "main",
        destination,
        token,
      });
    } catch (error) {
      // GitHub is the source of truth, but a verified R2 bundle can still bring the project back.
      this.log({ event: "durability_restore_github_failed", workspace: target.workspaceKey, code: code(error) });
      if (this.deps.snapshot && (await this.restoreFromSnapshot(target)) === "restored") return "restored";
      throw error;
    } finally {
      await this.deps.github.revoke(token);
    }
    const registered = await target.registerApp({ path: destination, name: info.name });
    this.log({
      event: "durability_restore",
      workspace: target.workspaceKey,
      sha: info.lastPushedSha.slice(0, 12),
      appId: registered.appId,
      durationMs: Date.now() - startedAt,
    });
    return "restored";
  }
}

export { SandboxGitError };
