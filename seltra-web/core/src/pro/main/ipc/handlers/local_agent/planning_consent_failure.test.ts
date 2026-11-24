import { describe, expect, it } from "vitest";
import { isTerminalPlanningConsentFailure } from "./planning_consent_failure";

describe("isTerminalPlanningConsentFailure", () => {
  it.each([
    "User denied permission for planning_questionnaire",
    'Required planning tool "planning_questionnaire" timed out waiting for a responder.',
    'Required planning tool "planning_questionnaire" had no responder.',
  ])("matches the complete required-tool failure: %s", (message) => {
    expect(
      isTerminalPlanningConsentFailure("planning_questionnaire", message),
    ).toBe(true);
  });

  it("does not classify filesystem EACCES errors as consent failures", () => {
    expect(
      isTerminalPlanningConsentFailure(
        "planning_questionnaire",
        "EACCES: permission denied, open '/workspace/app.ts'",
      ),
    ).toBe(false);
  });

  it("does not accept a consent failure with trailing error details", () => {
    expect(
      isTerminalPlanningConsentFailure(
        "planning_questionnaire",
        "User denied permission for planning_questionnaire; retrying",
      ),
    ).toBe(false);
  });
});
