CREATE TABLE "core_ws_tickets" (
  "jti" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "core_ws_tickets_pkey" PRIMARY KEY ("jti")
);

CREATE INDEX "core_ws_tickets_expiresAt_idx"
  ON "core_ws_tickets"("expiresAt");
