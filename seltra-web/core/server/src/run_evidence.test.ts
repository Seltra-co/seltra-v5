import { describe, expect, it } from "vitest";
import {
  collectRunEvidence,
  entryScript,
  localAssetReferences,
  parseBrowserQa,
  parseFileList,
  verifyManifest,
  type EvidenceExec,
} from "./run_evidence.js";

const HASH = "a".repeat(64);
const INDEX = `<!doctype html><html><head><link rel="icon" href="/favicon.png"><link href="https://fonts.example/x.css" rel="stylesheet"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`;
const PACKAGE = JSON.stringify({ scripts: { dev: "vite", build: "vite build" } });
const file = (path: string) => ({ path, bytes: 10, sha256: HASH });

describe("run evidence parsing", () => {
  it("parses hash, size and path lines and skips malformed or escaping ones", () => {
    const output = [
      `${HASH} 12 ./src/main.tsx`,
      `${HASH} 5 ./public/my image.png`,
      "not a line",
      `${HASH} 1 ./../escape`,
    ].join("\n");
    expect(parseFileList(output)).toEqual([
      { path: "src/main.tsx", bytes: 12, sha256: HASH },
      { path: "public/my image.png", bytes: 5, sha256: HASH },
    ]);
  });

  it("finds the entry script and local asset references but not external URLs or the entry itself", () => {
    expect(entryScript(INDEX)).toBe("src/main.tsx");
    expect(localAssetReferences(INDEX)).toEqual(["/favicon.png"]);
  });
});

describe("manifest verification", () => {
  const files = [file("index.html"), file("package.json"), file("src/main.tsx"), file("public/favicon.png")];

  it("verifies a complete workspace", () => {
    expect(verifyManifest({ files, packageJson: PACKAGE, indexHtml: INDEX })).toEqual({
      verified: true,
      pagesRouted: true,
      assetsVerified: true,
      packageScriptsValid: true,
      mismatches: [],
    });
  });

  it("reports a missing referenced asset, entry script and build script instead of passing", () => {
    const result = verifyManifest({
      files: [file("index.html"), file("package.json")],
      packageJson: JSON.stringify({ scripts: { dev: "vite" } }),
      indexHtml: INDEX,
    });
    expect(result.verified).toBe(false);
    expect(result.pagesRouted).toBe(false);
    expect(result.assetsVerified).toBe(false);
    expect(result.packageScriptsValid).toBe(false);
    expect(result.mismatches).toEqual(
      expect.arrayContaining([
        "package.json must define dev and build scripts.",
        "The entry script src/main.tsx is missing.",
        "Referenced asset /favicon.png is missing.",
      ]),
    );
  });

  it("fails an empty workspace", () => {
    const result = verifyManifest({ files: [], packageJson: undefined, indexHtml: undefined });
    expect(result.verified).toBe(false);
    expect(result.mismatches).toContain("The workspace has no source files.");
  });
});

describe("collectRunEvidence", () => {
  const listing = [`${HASH} 3 ./index.html`, `${HASH} 3 ./package.json`, `${HASH} 3 ./src/main.tsx`, `${HASH} 3 ./public/favicon.png`].join("\n");
  const fakeExec = (buildExit: number): { exec: EvidenceExec; calls: string[][] } => {
    const calls: string[][] = [];
    const exec: EvidenceExec = async (argv) => {
      calls.push(argv);
      if (argv[0] === "npm") return { exitCode: buildExit, stdout: "" };
      if (argv[0] === "sh") return { exitCode: 0, stdout: listing };
      if (argv.at(-1) === "package.json") return { exitCode: 0, stdout: PACKAGE };
      if (argv.at(-1) === "index.html") return { exitCode: 0, stdout: INDEX };
      return { exitCode: 1, stdout: "" };
    };
    return { exec, calls };
  };

  it("records an executed passing build, a verified manifest, the files and unavailable browser QA", async () => {
    const { exec } = fakeExec(0);
    let tick = 1_000;
    const evidence = await collectRunEvidence({ exec, appDir: "/workspace/apps/shop", now: () => (tick += 500) });
    expect(evidence.build).toEqual({ executed: true, exitCode: 0, durationMs: 500, command: "npm run build" });
    expect(evidence.manifest.verified).toBe(true);
    expect(evidence.files).toHaveLength(4);
    expect(evidence.browserQa.status).toBe("unavailable");
  });

  it("reports a failing build exactly as it happened", async () => {
    const { exec } = fakeExec(2);
    const evidence = await collectRunEvidence({ exec, appDir: "/workspace/apps/shop" });
    expect(evidence.build.exitCode).toBe(2);
    expect(evidence.build.executed).toBe(true);
  });

  it("treats a build that cannot run as a failed build, never a pass", async () => {
    const exec: EvidenceExec = async (argv) => {
      if (argv[0] === "npm") throw new Error("sandbox unreachable");
      return { exitCode: 1, stdout: "" };
    };
    const evidence = await collectRunEvidence({ exec, appDir: "/workspace/apps/shop" });
    expect(evidence.build.exitCode).not.toBe(0);
    expect(evidence.manifest.verified).toBe(false);
  });
});

describe("parseBrowserQa", () => {
  const line = (value: unknown) => `noise
QA_RESULT:${JSON.stringify(value)}
`;

  it("keeps a clean pass with its screenshot evidence", () => {
    const qa = parseBrowserQa(line({ status: "passed", consoleErrors: [], failedRequests: [], findings: [], screenshotPath: "/workspace/tmp/qa/m.png", screenshotBytes: 5328 }));
    expect(qa).toEqual({ status: "passed", consoleErrors: [], failedRequests: [], findings: [], screenshotPath: "/workspace/tmp/qa/m.png", screenshotBytes: 5328 });
  });

  it("never trusts a pass that still lists findings", () => {
    const qa = parseBrowserQa(line({ status: "passed", findings: [{ severity: "high", code: "broken_images", message: "x" }] }));
    expect(qa.status).toBe("issues");
  });

  it("reports findings, bounded and typed", () => {
    const qa = parseBrowserQa(line({ status: "issues", consoleErrors: ["mobile: boom"], findings: Array.from({ length: 40 }, (_, i) => ({ severity: "weird", code: `c${i}`, message: "m".repeat(500) })) }));
    expect(qa.status).toBe("issues");
    if (qa.status === "issues") {
      expect(qa.findings).toHaveLength(25);
      expect(qa.findings[0].severity).toBe("low");
      expect(qa.findings[0].message.length).toBe(240);
    }
  });

  it("is unavailable, with the reason, when the runner could not run or printed nothing", () => {
    expect(parseBrowserQa(line({ status: "unavailable", reason: "no chromium" }))).toEqual({ status: "unavailable", reason: "no chromium" });
    expect(parseBrowserQa("nothing useful").status).toBe("unavailable");
    expect(parseBrowserQa("QA_RESULT:{not json").status).toBe("unavailable");
  });
});
