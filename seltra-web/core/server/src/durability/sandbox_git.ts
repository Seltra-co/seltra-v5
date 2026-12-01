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
export const SECRET_FILE = /(^|\/)(\.env(\..+)?|[^/]*\.pem|[^/]*\.key|id_rsa[^/]*|[^/]*\.p12|credentials\.json)$/i;
export const TEMPLATE_FILE = /\.(example|sample|template)$/i;

const IGNORE_SCRIPT = [
  "touch .gitignore",
  // The negations come right after `.env.*` so templates such as .env.example are kept.
  'for p in node_modules dist build .vite .next coverage .env ".env.*" "!.env.example" "!.env.sample" "!.env.template" "*.pem" "*.key" credentials.json .DS_Store; do',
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

/**
 * Prints the tree of the working tree as it would be saved, built from a private temporary index so
 * that nothing the runtime committed earlier (and nothing in `.gitignore`) can leak into it.
 */
/** Writes the working tree (ignore rules applied) as a git tree through a throwaway index and prints its id. */
export const SNAPSHOT_SCRIPT = [
  "set -e",
  'idx="$(mktemp -u /workspace/tmp/seltra-save-index.XXXXXX)"',
  "trap 'rm -f \"$idx\"' EXIT",
  'GIT_INDEX_FILE="$idx" git add -A',
  'GIT_INDEX_FILE="$idx" git write-tree',
].join("\n");

/**
 * Saves the working tree as one commit on top of the remote branch (a fast-forward), without ever
 * pushing the app's local git history. That history is written by the runtime's own auto-commits and
 * can contain files that must not leave the sandbox, so it is deliberately not what gets pushed: each
 * save is a clean snapshot, and the chain of saves is the history on GitHub.
 */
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
  const sha = (value: string, label: string): string => {
    const trimmed = value.trim().split(/\s+/).pop() ?? "";
    if (!SHA.test(trimmed))
      throw new SandboxGitError("GIT_OPERATION_FAILED", `git ${label} returned an invalid revision.`);
    return trimmed;
  };

  await must("ignore rules", run(["sh", "-c", IGNORE_SCRIPT], appDir));
  // A git directory is only needed as an object store for the snapshot.
  const inside = await git(["rev-parse", "--is-inside-work-tree"]);
  if (inside.exitCode !== 0) await must("init", git(["init", "-b", branch]));

  const tree = sha((await must("snapshot", run(["sh", "-c", SNAPSHOT_SCRIPT], appDir))).stdout, "write-tree");

  // Nothing that looks like a secret may leave the sandbox, whatever the agent wrote.
  const flagged = (await must("ls-tree", git(["ls-tree", "-r", "--name-only", tree]))).stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((file) => file && SECRET_FILE.test(file) && !TEMPLATE_FILE.test(file));
  if (flagged.length)
    throw new SandboxGitError(
      "SECRET_FILE_TRACKED",
      `Refusing to push: ${flagged.slice(0, 3).join(", ")} look like secret files.`,
    );

  // Where the remote branch is now. GitHub is the source of truth for the chain of saves.
  const remote = await git([...authArgs(token), "ls-remote", url, `refs/heads/${branch}`]);
  if (remote.exitCode !== 0)
    throw new SandboxGitError(
      "GITHUB_PUSH_FAILED",
      `Could not read the saved branch: ${tail(remote.stdout + " " + remote.stderr, secrets)}`,
    );
  const remoteHead = remote.stdout.trim().split(/\s+/)[0] ?? "";
  let parent: string | undefined;
  if (remoteHead) {
    if (!SHA.test(remoteHead))
      throw new SandboxGitError("GITHUB_PUSH_FAILED", "GitHub returned an invalid branch revision.");
    const fetched = await git([...authArgs(token), "fetch", "--no-tags", url, branch]);
    if (fetched.exitCode !== 0)
      throw new SandboxGitError(
        "GITHUB_PUSH_FAILED",
        `Could not fetch the saved branch: ${tail(fetched.stdout + " " + fetched.stderr, secrets)}`,
      );
    const remoteTree = sha((await must("rev-parse", git(["rev-parse", `${remoteHead}^{tree}`]))).stdout, "rev-parse");
    if (remoteTree === tree) return { sha: remoteHead, changed: false };
    parent = remoteHead;
  }

  const created = await must(
    "commit-tree",
    git([
      "-c",
      `user.name=${input.author.name}`,
      "-c",
      `user.email=${input.author.email}`,
      "commit-tree",
      tree,
      ...(parent ? ["-p", parent] : []),
      "-m",
      input.message,
    ]),
  );
  const commit = sha(created.stdout, "commit-tree");
  // Keeps the object reachable and records the save locally; the runtime's own branch is untouched.
  await must("update-ref", git(["update-ref", "refs/seltra/saved", commit]));

  // A fast-forward on top of the remote head: never forced.
  const pushed = await git([...authArgs(token), "push", url, `${commit}:refs/heads/${branch}`]);
  if (pushed.exitCode !== 0)
    throw new SandboxGitError(
      "GITHUB_PUSH_FAILED",
      `GitHub push failed: ${tail(pushed.stdout + " " + pushed.stderr, secrets)}`,
    );

  // Durable only once GitHub itself reports the commit.
  const verify = await git([...authArgs(token), "ls-remote", url, `refs/heads/${branch}`]);
  if (verify.exitCode !== 0 || verify.stdout.trim().split(/\s+/)[0] !== commit)
    throw new SandboxGitError("GITHUB_PUSH_UNVERIFIED", "GitHub did not report the pushed commit.");
  return { sha: commit, changed: true };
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
