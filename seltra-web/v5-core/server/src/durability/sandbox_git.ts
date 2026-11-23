export type ExecResult = { exitCode: number; stdout: string; stderr: string };

/** Runs one command inside the workspace sandbox (see CloudflareSandboxProvider.exec). */
export type SandboxRun = (
  argv: string[],
  cwd: string,
  timeoutMs?: number,
) => Promise<ExecResult>;

export class SandboxGitError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const SHA = /^[0-9a-f]{40,64}$/i;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/;
const REPO_FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const APP_DIR = /^\/workspace\/apps\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;
/** Files that must never be pushed. `.env.example`-style templates are fine. */
const SECRET_FILE = /(^|\/)(\.env(\..+)?|[^/]*\.pem|[^/]*\.key|id_rsa[^/]*|[^/]*\.p12|credentials\.json)$/i;
const TEMPLATE_FILE = /\.(example|sample|template)$/i;

const IGNORE_SCRIPT = [
  "touch .gitignore",
  // The negations come right after `.env.*` so templates such as .env.example are kept.
  'for p in node_modules dist build .vite .next coverage .env ".env.*" "!.env.example" "!.env.sample" "!.env.template" "*.pem" "*.key" .DS_Store; do',
  '  grep -qxF -- "$p" .gitignore || printf "%s\\n" "$p" >> .gitignore',
  "done",
].join("\n");

/** The token reaches git only as a one-shot config header; it is never written to .git/config. */
export function authArgs(token: string): string[] {
  const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  return ["-c", `http.https://github.com/.extraheader=${header}`];
}

/** Removes every secret form (raw and base64 header value) from text that may be logged. */
export function redact(text: string, secrets: string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (!secret) continue;
    const forms = [
      secret,
      Buffer.from(`x-access-token:${secret}`).toString("base64"),
    ];
    for (const form of forms) out = out.split(form).join("[redacted]");
  }
  return out;
}

function tail(text: string, secrets: string[]): string {
  return redact(text.trim().split("\n").slice(-3).join(" | "), secrets).slice(0, 240);
}

function repoUrl(fullName: string): string {
  if (!REPO_FULL_NAME.test(fullName))
    throw new SandboxGitError("GITHUB_REPOSITORY_INVALID", "Repository name is invalid.");
  return `https://github.com/${fullName}.git`;
}

export async function saveSource(
  run: SandboxRun,
  input: {
    appDir: string;
    repoFullName: string;
    branch: string;
    token: string;
    author: { name: string; email: string };
    message: string;
  },
): Promise<{ sha: string; changed: boolean }> {
  const { appDir, branch, token } = input;
  if (!APP_DIR.test(appDir))
    throw new SandboxGitError("APP_PATH_FORBIDDEN", "App path is outside the sandbox apps directory.");
  if (!BRANCH.test(branch) || branch.includes(".."))
    throw new SandboxGitError("BRANCH_INVALID", "Branch name is invalid.");
  const url = repoUrl(input.repoFullName);
  const secrets = [token];
  const git = (args: string[], timeoutMs = 120_000) => run(["git", ...args], appDir, timeoutMs);
  const must = async (label: string, result: Promise<ExecResult>): Promise<ExecResult> => {
    const done = await result;
    if (done.exitCode !== 0)
      throw new SandboxGitError(
        "GIT_OPERATION_FAILED",
        `git ${label} failed (exit ${done.exitCode}): ${tail(done.stdout + " " + done.stderr, secrets)}`,
      );
    return done;
  };

  await must("ignore rules", run(["sh", "-c", IGNORE_SCRIPT], appDir));
  const inside = await git(["rev-parse", "--is-inside-work-tree"]);
  if (inside.exitCode !== 0) await must("init", git(["init", "-b", branch]));
  await must("config", git(["config", "user.name", input.author.name]));
  await must("config", git(["config", "user.email", input.author.email]));

  const status = await must("status", git(["status", "--porcelain", "--untracked-files=all"]));
  const changed = status.stdout.trim().length > 0;
  if (changed) {
    await must("add", git(["add", "-A"]));
    await must("commit", git(["commit", "-m", input.message]));
  }

  // Nothing that looks like a secret may leave the sandbox, whatever the agent committed.
  const tracked = (await must("ls-files", git(["ls-files"]))).stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((file) => file && SECRET_FILE.test(file) && !TEMPLATE_FILE.test(file));
  if (tracked.length)
    throw new SandboxGitError(
      "SECRET_FILE_TRACKED",
      `Refusing to push: ${tracked.slice(0, 3).join(", ")} look like secret files.`,
    );

  const readHead = async () => {
    const head = (await must("rev-parse", git(["rev-parse", "HEAD"]))).stdout.trim();
    if (!SHA.test(head))
      throw new SandboxGitError("GIT_OPERATION_FAILED", "git returned an invalid revision.");
    return head;
  };
  let sha = await readHead();

  const pushArgs = [...authArgs(token), "push", url, `HEAD:refs/heads/${branch}`];
  let pushed = await git(pushArgs);
  if (pushed.exitCode !== 0) {
    // The branch may have moved. Rebase once onto it; never force-push.
    const fetched = await git([...authArgs(token), "fetch", url, branch]);
    if (fetched.exitCode !== 0)
      throw new SandboxGitError(
        "GITHUB_PUSH_FAILED",
        `GitHub push failed: ${tail(pushed.stdout + " " + pushed.stderr, secrets)}`,
      );
    const rebased = await git(["rebase", "FETCH_HEAD"]);
    if (rebased.exitCode !== 0) {
      await git(["rebase", "--abort"]);
      throw new SandboxGitError(
        "SOURCE_DIVERGED",
        "The GitHub branch has commits this workspace cannot rebase cleanly.",
      );
    }
    sha = await readHead();
    pushed = await git(pushArgs);
    if (pushed.exitCode !== 0)
      throw new SandboxGitError(
        "GITHUB_PUSH_FAILED",
        `GitHub push failed: ${tail(pushed.stdout + " " + pushed.stderr, secrets)}`,
      );
  }

  // Durable only once GitHub itself reports the commit.
  const remote = await git([...authArgs(token), "ls-remote", url, `refs/heads/${branch}`]);
  const remoteSha = remote.stdout.trim().split(/\s+/)[0];
  if (remote.exitCode !== 0 || remoteSha !== sha)
    throw new SandboxGitError(
      "GITHUB_PUSH_UNVERIFIED",
      "GitHub did not report the pushed commit.",
    );
  return { sha, changed };
}

export async function restoreSource(
  run: SandboxRun,
  input: {
    repoFullName: string;
    sha: string;
    branch: string;
    destination: string;
    token: string;
  },
): Promise<void> {
  const { destination, branch, token, sha } = input;
  if (!APP_DIR.test(destination))
    throw new SandboxGitError("APP_PATH_FORBIDDEN", "Destination is outside the sandbox apps directory.");
  if (!BRANCH.test(branch) || branch.includes(".."))
    throw new SandboxGitError("BRANCH_INVALID", "Branch name is invalid.");
  if (!SHA.test(sha))
    throw new SandboxGitError("SHA_INVALID", "Saved revision is invalid.");
  const url = repoUrl(input.repoFullName);
  const secrets = [token];
  // Never overwrite files that are already there.
  const free = await run(
    ["sh", "-c", 'test ! -e "$1" || { test -d "$1" && [ -z "$(ls -A "$1")" ] && rmdir "$1"; }', "sh", destination],
    "/workspace/apps",
  );
  if (free.exitCode !== 0)
    throw new SandboxGitError("RESTORE_TARGET_EXISTS", "The restore destination already has files.");
  const cloned = await run(
    ["git", ...authArgs(token), "clone", "--no-checkout", url, destination],
    "/workspace/apps",
    180_000,
  );
  if (cloned.exitCode !== 0)
    throw new SandboxGitError(
      "WORKSPACE_RESTORE_FAILED",
      `git clone failed: ${tail(cloned.stdout + " " + cloned.stderr, secrets)}`,
    );
  const checkout = await run(["git", "checkout", "-B", branch, sha], destination);
  if (checkout.exitCode !== 0)
    throw new SandboxGitError(
      "WORKSPACE_RESTORE_FAILED",
      `git checkout failed: ${tail(checkout.stdout + " " + checkout.stderr, secrets)}`,
    );
  const head = await run(["git", "rev-parse", "HEAD"], destination);
  if (head.exitCode !== 0 || head.stdout.trim() !== sha)
    throw new SandboxGitError("WORKSPACE_RESTORE_FAILED", "Restored revision does not match the saved one.");
}
