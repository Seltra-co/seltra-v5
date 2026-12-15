import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

const base = {
  GATEWAY_JWT_SECRET: "x".repeat(32),
  GATEWAY_ADMIN_EMAIL: "admin@example.test",
  GATEWAY_ADMIN_PASSWORD: "test-password",
  RUNTIME_RPC_URL: "http://127.0.0.1:9000",
  RUNTIME_RPC_SECRET: "test-rpc-secret",
  WORKSPACE_MODEL_TOKEN: "test-model-token",
};

describe("loadConfig AI_MODEL_IMAGE", () => {
  it("keeps only the model id when a note was pasted after it", () => {
    const config = loadConfig({
      ...base,
      AI_MODEL_IMAGE:
        "@cf/black-forest-labs/flux-2-klein-4b      (prod has the retired SDXL)",
    });
    expect(config.AI_MODEL_IMAGE).toBe("@cf/black-forest-labs/flux-2-klein-4b");
  });

  it("leaves a blank setting unset", () => {
    expect(loadConfig({ ...base, AI_MODEL_IMAGE: "   " }).AI_MODEL_IMAGE).toBeUndefined();
    expect(loadConfig(base).AI_MODEL_IMAGE).toBeUndefined();
  });
});
