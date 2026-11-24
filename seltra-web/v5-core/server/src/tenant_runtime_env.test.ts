import { describe, expect, it } from "vitest";
import { runtimeEnvironment } from "./tenant_runtime_supervisor.js";

const values = {
  workspaceKey: "abc123",
  userData: "u",
  apps: "a",
  temp: "t",
  port: 1,
  rpcSecret: "r",
  secretsKey: "k",
  modelToken: "m",
  creditIdentityToken: "c",
  engineApiKey: "e",
  engineUrl: "http://engine",
  gatewayPort: 8080,
};

describe("runtimeEnvironment", () => {
  it("passes the preview frame-ancestors list so the dashboard origin can embed previews", () => {
    const env = runtimeEnvironment(
      {
        WEB_RUNTIME_FRAME_ANCESTORS: "http://localhost:8080 http://localhost:3000",
        GATEWAY_ALLOWED_ORIGINS: "http://localhost:8080,http://localhost:3000",
      },
      values,
    );
    expect(env.WEB_RUNTIME_FRAME_ANCESTORS).toBe(
      "http://localhost:8080 http://localhost:3000",
    );
  });

  it("derives frame-ancestors from GATEWAY_ALLOWED_ORIGINS when the launcher did not set it", () => {
    // Step 2 shakedown: the Core server env carried GATEWAY_ALLOWED_ORIGINS only, so the
    // preview proxy allowed just http://localhost:8080 and the dashboard (:3000) was blocked.
    const env = runtimeEnvironment(
      { GATEWAY_ALLOWED_ORIGINS: "http://localhost:8080, http://localhost:3000/,http://localhost:8080" },
      values,
    );
    expect(env.WEB_RUNTIME_FRAME_ANCESTORS).toBe("http://localhost:8080 http://localhost:3000");
    expect(runtimeEnvironment({}, values).WEB_RUNTIME_FRAME_ANCESTORS).toBeUndefined();
  });

  it("still withholds secrets from the tenant runtime", () => {
    const env = runtimeEnvironment(
      { GATEWAY_ADMIN_PASSWORD: "x", SOME_API_KEY: "y" },
      values,
    );
    expect(env.GATEWAY_ADMIN_PASSWORD).toBeUndefined();
    expect(env.SOME_API_KEY).toBeUndefined();
  });
});
