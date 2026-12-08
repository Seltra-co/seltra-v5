import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { z } from "zod";

import {
  AgentContext,
  ToolDefinition,
  escapeXmlAttr,
  escapeXmlContent,
} from "./types";
import { takeFigmaComparison } from "@/ipc/utils/figma_assets";

/**
 * check_in_browser: the agent's own way to see its app the way a visitor does.
 *
 * It is deliberately NOT a shell. It takes no arguments and runs exactly two fixed commands in the app folder:
 * the project's production build, then the baked browser check (`/opt/dyad/browser_qa.mjs`: headless Chromium at a
 * phone and a desktop size). Nothing the model writes reaches a command line.
 */

const QA_SCRIPT = "/opt/dyad/browser_qa.mjs";
const BUILD_TIMEOUT_MS = 5 * 60_000;
const QA_TIMEOUT_MS = 3 * 60_000;
const MAX_RUNS_PER_APP = 6;
const MAX_OUTPUT_CHARS = 6_000;

const runsByApp = new Map<string, number>();

const checkInBrowserSchema = z.object({});

type CommandResult = { exitCode: number; output: string; timedOut: boolean };

function run(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    let output = "";
    let timedOut = false;
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, CI: "1", FORCE_COLOR: "0" },
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const append = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > 200_000) output = output.slice(-100_000);
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ exitCode: 1, output: `${output}\n${error.message}`, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, output, timedOut });
    });
  });
}

type QaFinding = { severity?: string; code?: string; message?: string; viewport?: string };
type QaResult = {
  status?: string;
  reason?: string;
  findings?: QaFinding[];
  consoleErrors?: string[];
  failedRequests?: string[];
};

export function parseQaResult(stdout: string): QaResult | null {
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((candidate) => candidate.startsWith("QA_RESULT:"));
  if (!line) return null;
  try {
    return JSON.parse(line.slice("QA_RESULT:".length)) as QaResult;
  } catch {
    return null;
  }
}

/** The text the model sees. Plain, bounded, and it never turns a failure into a pass. */
export function formatCheckResult(build: CommandResult, qa: QaResult | null): string {
  if (build.timedOut || build.exitCode !== 0) {
    const tail = build.output.trim().slice(-MAX_OUTPUT_CHARS);
    return `The production build FAILED${build.timedOut ? " (timed out)" : ""}. Fix these errors, then run check_in_browser again.\n\n${tail}`;
  }
  if (!qa) {
    return "The build passed, but the browser check produced no result. Do not claim the page was checked in a browser.";
  }
  if (qa.status === "unavailable") {
    return `The build passed, but the browser could not run (${qa.reason ?? "no reason given"}). Do not claim the page was checked in a browser.`;
  }
  const findings = Array.isArray(qa.findings) ? qa.findings : [];
  const lines = [
    "The build passed and the app was opened in a real browser at phone (390px) and desktop (1440px) sizes.",
  ];
  if (findings.length === 0) {
    lines.push("The browser check found no problems.");
  } else {
    lines.push(`The browser check found ${findings.length} problem${findings.length === 1 ? "" : "s"}. Fix each one, then run check_in_browser again:`);
    for (const finding of findings.slice(0, 25)) {
      lines.push(`- [${finding.severity ?? "info"}] ${finding.message ?? finding.code ?? "problem"}${finding.viewport ? ` (${finding.viewport})` : ""}`);
    }
  }
  return lines.join("\n").slice(0, MAX_OUTPUT_CHARS);
}

export const checkInBrowserTool: ToolDefinition<
  z.infer<typeof checkInBrowserSchema>
> = {
  name: "check_in_browser",
  description: `Build the app and open it in a real headless browser at a phone size (390px) and a desktop size (1440px), the way a visitor would see it.

It reports build errors and what the browser found: blank or not-found pages, sideways scrolling, broken or repeated images, console errors, failed requests, missing alt text and a default page title.

- Takes no arguments. It is not a shell and cannot run anything else.
- Run it once the pages are written, fix every problem it reports, then run it again.
- Only say you checked the app in a browser if this tool returned a result.`,
  inputSchema: checkInBrowserSchema,
  defaultConsent: "always",
  modifiesState: false,
  mutationTracking: "none",

  isEnabled: () => fs.existsSync(QA_SCRIPT),

  buildXml: (_args, isComplete) =>
    isComplete ? undefined : `<dyad-status title="Checking the app in a browser" state="in-progress">`,

  execute: async (_args, ctx: AgentContext) => {
    const appPath = ctx.appPath;
    const used = (runsByApp.get(appPath) ?? 0) + 1;
    runsByApp.set(appPath, used);
    if (used > MAX_RUNS_PER_APP) {
      return "The browser check has already run several times on this app. Stop checking and describe honestly what you verified and what you did not.";
    }

    ctx.onXmlStream(`<dyad-status title="Checking the app in a browser" state="in-progress">`);
    try {
      const build = await run("npm", ["run", "build"], appPath, BUILD_TIMEOUT_MS);
      let qa: QaResult | null = null;
      if (!build.timedOut && build.exitCode === 0) {
        const result = await run("node", [QA_SCRIPT, appPath, path.join(appPath, ".dyad", "qa")], appPath, QA_TIMEOUT_MS);
        qa = parseQaResult(result.output);
      }
      let text = formatCheckResult(build, qa);
      const comparison = qa && qa.status !== "unavailable" ? takeFigmaComparison(appPath) : null;
      if (comparison) {
        ctx.appendUserMessage(comparison);
        text += "\nThis app is rebuilding a Figma design: compare the screenshot that follows with the design render before finishing.";
      }
      const failed = build.exitCode !== 0 || build.timedOut || qa?.status === "issues";
      ctx.onXmlComplete(
        `<dyad-status title="${escapeXmlAttr(failed ? "Checked the app in a browser and found problems" : qa?.status === "passed" ? "Checked the app in a browser" : "Built the app")}" state="${failed ? "warning" : "finished"}">${escapeXmlContent(text)}</dyad-status>`,
      );
      return text;
    } catch (error) {
      const message = `The check could not run: ${error instanceof Error ? error.message : String(error)}. Do not claim the page was checked in a browser.`;
      ctx.onXmlComplete(
        `<dyad-status title="The browser check could not run" state="warning">${escapeXmlContent(message)}</dyad-status>`,
      );
      return message;
    }
  },
};
