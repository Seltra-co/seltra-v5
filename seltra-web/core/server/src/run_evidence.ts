/**
 * Build evidence collected by the gateway from the real sandbox workspace.
 *
 * The Backend only marks a run completed when it holds evidence that the app really built: an executed
 * build with exit code 0, a verified file manifest and persisted file rows. The gateway is the one component
 * that can observe those facts (it can run commands in the sandbox), so it collects them here after the
 * verified save and reports them to the Backend. Nothing in this file invents a result: a failed build or a
 * missing referenced asset is reported as it was found and the Backend then rejects the run honestly.
 *
 * Browser QA runs `/opt/dyad/browser_qa.mjs` in the sandbox (headless Chromium, phone and desktop sizes). If the
 * browser cannot run, the result is `unavailable` with the reason; it is never reported as a pass.
 */

export type EvidenceExec = (
  argv: string[],
  options: { cwd: string; timeoutMs: number },
) => Promise<{ exitCode: number; stdout: string; stderr?: string }>;

export type EvidenceFile = { path: string; bytes: number; sha256: string };

export type RunEvidence = {
  build: { executed: boolean; exitCode: number; durationMs: number; command: string };
  manifest: {
    verified: boolean;
    pagesRouted: boolean;
    assetsVerified: boolean;
    packageScriptsValid: boolean;
    mismatches: string[];
  };
  browserQa: BrowserQaEvidence;
  files: EvidenceFile[];
};

export type BrowserQaFinding = { severity: "high" | "medium" | "low"; code: string; message: string; viewport?: string };
export type BrowserQaEvidence =
  | { status: "unavailable"; reason: string }
  | {
      status: "passed" | "issues";
      consoleErrors: string[];
      failedRequests: string[];
      screenshotPath?: string;
      screenshotBytes?: number;
      findings: BrowserQaFinding[];
    };

const QA_SCRIPT = "/opt/dyad/browser_qa.mjs";
const QA_TIMEOUT_MS = 150_000;

/** Parses the runner's `QA_RESULT:{json}` line into a bounded, validated evidence object. */
export function parseBrowserQa(stdout: string): BrowserQaEvidence {
  const line = stdout.split(/\r?\n/).reverse().find((entry) => entry.startsWith("QA_RESULT:"));
  if (!line) return { status: "unavailable", reason: "Browser QA produced no result." };
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(line.slice("QA_RESULT:".length)) as Record<string, unknown>;
  } catch {
    return { status: "unavailable", reason: "Browser QA result could not be read." };
  }
  if (raw.status !== "passed" && raw.status !== "issues") {
    return { status: "unavailable", reason: typeof raw.reason === "string" ? raw.reason.slice(0, 300) : "Browser QA was not available." };
  }
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 10).map((item) => item.slice(0, 200)) : []);
  const findings: BrowserQaFinding[] = Array.isArray(raw.findings)
    ? raw.findings
        .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
        .slice(0, 25)
        .map((item) => ({
          severity: item.severity === "high" || item.severity === "medium" ? item.severity : "low",
          code: String(item.code ?? "finding").slice(0, 40),
          message: String(item.message ?? "").slice(0, 240),
          ...(typeof item.viewport === "string" ? { viewport: item.viewport.slice(0, 20) } : {}),
        }))
    : [];
  const screenshotBytes = Number.isSafeInteger(raw.screenshotBytes) && (raw.screenshotBytes as number) > 0 ? (raw.screenshotBytes as number) : undefined;
  return {
    // A "passed" claim is only trusted when nothing was found.
    status: raw.status === "passed" && findings.length === 0 ? "passed" : "issues",
    consoleErrors: strings(raw.consoleErrors),
    failedRequests: strings(raw.failedRequests),
    ...(typeof raw.screenshotPath === "string" ? { screenshotPath: raw.screenshotPath.slice(0, 300) } : {}),
    ...(screenshotBytes ? { screenshotBytes } : {}),
    findings,
  };
}

export const MAX_EVIDENCE_FILES = 2_000;
const BUILD_TIMEOUT_MS = 240_000;
const BUILD_COMMAND = "npm run build";

// Lists every source file with its hash and size. node_modules, build output, git data, caches and secret
// files are not part of the manifest (the durable save excludes them too).
const LIST_FILES_SCRIPT = [
  "find . -type f",
  "-not -path './node_modules/*'",
  "-not -path './dist/*'",
  "-not -path './.git/*'",
  "-not -path './.swc-cache/*'",
  "-not -path './.vite/*'",
  "-not -name '.env' -not -name '.env.*'",
  `| head -n ${MAX_EVIDENCE_FILES}`,
  `| while IFS= read -r f; do printf '%s %s %s\\n' "$(sha256sum "$f" | cut -d' ' -f1)" "$(wc -c < "$f" | tr -d ' ')" "$f"; done`,
].join(" ");

/** Parses `<sha256> <bytes> <path>` lines; malformed lines are ignored. */
export function parseFileList(output: string): EvidenceFile[] {
  const files: EvidenceFile[] = [];
  for (const line of output.split("\n")) {
    const match = /^([a-f0-9]{64}) (\d+) (.+)$/.exec(line.trim());
    if (!match) continue;
    const path = match[3].replace(/^\.\//, "");
    if (!path || path.split("/").includes("..")) continue;
    files.push({ path, bytes: Number(match[2]), sha256: match[1] });
  }
  return files;
}

/** Local file references in index.html (`/favicon.png`, `/assets/x.svg`); external URLs and the Vite entry are skipped. */
export function localAssetReferences(indexHtml: string): string[] {
  const refs = new Set<string>();
  for (const match of indexHtml.matchAll(/\b(?:src|href)\s*=\s*["']([^"'#?]+)[^"']*["']/gi)) {
    const ref = match[1].trim();
    if (!ref.startsWith("/") || ref.startsWith("//")) continue;
    if (ref.startsWith("/src/")) continue;
    refs.add(ref);
  }
  return [...refs];
}

/** The module script index.html loads (`/src/main.tsx`), as a workspace-relative path. */
export function entryScript(indexHtml: string): string | undefined {
  const match = /<script[^>]*\btype\s*=\s*["']module["'][^>]*\bsrc\s*=\s*["']\/?([^"']+)["']/i.exec(indexHtml)
    ?? /<script[^>]*\bsrc\s*=\s*["']\/?([^"']+)["'][^>]*\btype\s*=\s*["']module["']/i.exec(indexHtml);
  return match?.[1];
}

export function verifyManifest(input: {
  files: EvidenceFile[];
  packageJson: string | undefined;
  indexHtml: string | undefined;
}): RunEvidence["manifest"] {
  const mismatches: string[] = [];
  const present = new Set(input.files.map((file) => file.path));
  if (!input.files.length) mismatches.push("The workspace has no source files.");

  let packageScriptsValid = false;
  try {
    const scripts = (JSON.parse(input.packageJson ?? "") as { scripts?: Record<string, unknown> }).scripts ?? {};
    packageScriptsValid = typeof scripts.build === "string" && scripts.build.length > 0 && typeof scripts.dev === "string" && scripts.dev.length > 0;
  } catch {
    // reported below
  }
  if (!packageScriptsValid) mismatches.push("package.json must define dev and build scripts.");

  let pagesRouted = false;
  let assetsVerified = false;
  if (input.indexHtml === undefined || !present.has("index.html")) {
    mismatches.push("index.html is missing.");
  } else {
    const entry = entryScript(input.indexHtml);
    pagesRouted = Boolean(entry && present.has(entry));
    if (!pagesRouted) mismatches.push(entry ? `The entry script ${entry} is missing.` : "index.html does not load an entry script.");
    const missing = localAssetReferences(input.indexHtml).filter((ref) => {
      const relative = ref.replace(/^\//, "");
      return !present.has(relative) && !present.has(`public/${relative}`);
    });
    assetsVerified = missing.length === 0;
    for (const ref of missing.slice(0, 20)) mismatches.push(`Referenced asset ${ref} is missing.`);
  }

  return {
    verified: mismatches.length === 0,
    pagesRouted,
    assetsVerified,
    packageScriptsValid,
    mismatches,
  };
}

export async function collectRunEvidence(input: {
  exec: EvidenceExec;
  appDir: string;
  now?: () => number;
}): Promise<RunEvidence> {
  const now = input.now ?? Date.now;
  const run = (argv: string[], timeoutMs: number) => input.exec(argv, { cwd: input.appDir, timeoutMs });

  const startedAt = now();
  let buildExit = 1;
  try {
    buildExit = (await run(["npm", "run", "build"], BUILD_TIMEOUT_MS)).exitCode;
  } catch {
    buildExit = 1;
  }
  const durationMs = now() - startedAt;

  const listing = await run(["sh", "-c", LIST_FILES_SCRIPT], 60_000);
  const files = listing.exitCode === 0 ? parseFileList(listing.stdout) : [];
  const readText = async (file: string) => {
    const result = await run(["head", "-c", "262144", file], 15_000).catch(() => undefined);
    return result && result.exitCode === 0 ? result.stdout : undefined;
  };
  const [packageJson, indexHtml] = await Promise.all([readText("package.json"), readText("index.html")]);

  let browserQa: BrowserQaEvidence = { status: "unavailable", reason: "Browser QA did not run because the build failed." };
  if (buildExit === 0) {
    try {
      const qa = await input.exec(["node", QA_SCRIPT, input.appDir], { cwd: input.appDir, timeoutMs: QA_TIMEOUT_MS });
      browserQa = parseBrowserQa(qa.stdout ?? "");
    } catch {
      browserQa = { status: "unavailable", reason: "Browser QA could not be started in the sandbox." };
    }
  }

  return {
    build: { executed: true, exitCode: buildExit, durationMs, command: BUILD_COMMAND },
    manifest: verifyManifest({ files, packageJson, indexHtml }),
    browserQa,
    files,
  };
}
