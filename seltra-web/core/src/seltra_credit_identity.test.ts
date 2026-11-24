import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signCreditIdentityToken } from "../server/src/credit_identity";

describe("tenant runtime engine credit identity", () => {
  it("signs the owner and tenant identity with the Core service secret", () => {
    const secret = "test-core-service-secret";
    const token = signCreditIdentityToken({ userId: "owner-1", tenantId: "tenant-1", secret, expiresAt: 1234 });
    const [encodedPayload, signature] = token.split(".");
    expect(signature).toBe(createHmac("sha256", secret).update(encodedPayload).digest("base64url"));
    expect(JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"))).toEqual({
      userId: "owner-1",
      tenantId: "tenant-1",
      expiresAt: 1234,
    });
  });
});
