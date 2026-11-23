import { describe, expect, it } from "vitest";
import {
  WebAdvancedSettingsPatchSchema,
  WebAdvancedSettingsSchema,
} from "./settings";

describe("web advanced settings contracts", () => {
  it("accepts only the non-secret advanced settings snapshot", () => {
    expect(
      WebAdvancedSettingsSchema.parse({
        enableSandboxScriptExecution: false,
        blockUnsafeNpmPackages: true,
        autoApproveNonSchemaSql: false,
      }),
    ).toEqual({
      enableSandboxScriptExecution: false,
      blockUnsafeNpmPackages: true,
      autoApproveNonSchemaSql: false,
    });
  });

  it("rejects credential fields in web settings updates", () => {
    expect(
      WebAdvancedSettingsPatchSchema.safeParse({
        enableSandboxScriptExecution: true,
        githubAccessToken: { value: "not-a-real-token" },
      }).success,
    ).toBe(false);
  });
});
