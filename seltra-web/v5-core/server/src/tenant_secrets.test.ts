import { describe, expect, it } from "vitest";
import { deriveWorkspaceSecret } from "./tenant_runtime_supervisor.js";

describe("deriveWorkspaceSecret", () => {
  it("is stable for the same workspace, so a restarted gateway can reattach to a running sandbox", () => {
    const a = deriveWorkspaceSecret("service-secret", "rpc", "0123456789ab", "project-1");
    const b = deriveWorkspaceSecret("service-secret", "rpc", "0123456789ab", "project-1");
    expect(a.equals(b)).toBe(true);
    expect(a.length).toBe(32);
  });

  it("differs per workspace, per purpose and per service secret", () => {
    const base = deriveWorkspaceSecret("service-secret", "rpc", "0123456789ab", "project-1");
    expect(base.equals(deriveWorkspaceSecret("service-secret", "rpc", "ba9876543210", "project-1"))).toBe(false);
    expect(base.equals(deriveWorkspaceSecret("service-secret", "rpc", "0123456789ab", "project-2"))).toBe(false);
    expect(base.equals(deriveWorkspaceSecret("service-secret", "model", "0123456789ab", "project-1"))).toBe(false);
    expect(base.equals(deriveWorkspaceSecret("other-secret", "rpc", "0123456789ab", "project-1"))).toBe(false);
  });

  it("never contains the service secret", () => {
    const value = deriveWorkspaceSecret("service-secret", "rpc", "0123456789ab", "project-1").toString("hex");
    expect(value).not.toContain(Buffer.from("service-secret").toString("hex"));
  });
});
