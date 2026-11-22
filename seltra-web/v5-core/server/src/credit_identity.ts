import { createHmac } from "node:crypto";

export function signCreditIdentityToken(input: {
  userId: string;
  tenantId: string;
  secret: string;
  expiresAt: number;
}): string {
  const payload = Buffer.from(JSON.stringify({
    userId: input.userId,
    tenantId: input.tenantId,
    expiresAt: input.expiresAt,
  })).toString("base64url");
  const signature = createHmac("sha256", input.secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}
