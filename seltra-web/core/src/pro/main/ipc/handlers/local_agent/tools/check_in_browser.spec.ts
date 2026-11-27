import { describe, expect, it } from "vitest";
import { formatCheckResult, parseQaResult } from "./check_in_browser";

const ok = { exitCode: 0, output: "", timedOut: false };

describe("check_in_browser result formatting", () => {
  it("reads the last QA_RESULT line only", () => {
    const stdout = `noise\nQA_RESULT:{"status":"issues"}\nmore\nQA_RESULT:{"status":"passed","findings":[]}\n`;
    expect(parseQaResult(stdout)?.status).toBe("passed");
    expect(parseQaResult("no result here")).toBeNull();
    expect(parseQaResult("QA_RESULT:{broken")).toBeNull();
  });

  it("never turns a failed build into a pass", () => {
    const text = formatCheckResult({ exitCode: 1, output: "error TS2304: Cannot find name", timedOut: false }, null);
    expect(text).toMatch(/FAILED/);
    expect(text).toContain("Cannot find name");
  });

  it("says the browser could not run instead of claiming a check", () => {
    expect(formatCheckResult(ok, { status: "unavailable", reason: "no chromium" })).toMatch(/could not run/);
    expect(formatCheckResult(ok, null)).toMatch(/Do not claim/);
  });

  it("lists findings and reports a clean run honestly", () => {
    const issues = formatCheckResult(ok, { status: "issues", findings: [{ severity: "high", message: "The page scrolls sideways by 12px.", viewport: "mobile" }] });
    expect(issues).toContain("sideways by 12px");
    expect(issues).toMatch(/1 problem/);
    expect(formatCheckResult(ok, { status: "passed", findings: [] })).toMatch(/no problems/);
  });
});

import { BUILD_MODE_TOOL_NAMES } from "../tool_definitions";

describe("check_in_browser availability", () => {
  it("is offered to the build-mode agent (a tool outside this allowlist is invisible to the model)", () => {
    expect(BUILD_MODE_TOOL_NAMES).toContain("check_in_browser");
  });
});
