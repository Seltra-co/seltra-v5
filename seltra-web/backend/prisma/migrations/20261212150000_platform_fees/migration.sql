-- Seltra's percentage on each paid order, kept apart from the merchants' ledgers. Additive.
-- No foreign keys on purpose: a deleted store or order must not erase what Seltra earned.
CREATE TABLE IF NOT EXISTS "PlatformFee" (
  "id"             TEXT NOT NULL,
  "orderId"        TEXT NOT NULL,
  "tenantId"       TEXT NOT NULL,
  "grossAmount"    DECIMAL(12,2) NOT NULL,
  "feePercent"     DECIMAL(5,2) NOT NULL,
  "feeAmount"      DECIMAL(12,2) NOT NULL,
  "merchantAmount" DECIMAL(12,2) NOT NULL,
  "currency"       TEXT NOT NULL DEFAULT 'GHS',
  "mode"           TEXT NOT NULL,
  "status"         TEXT NOT NULL,
  "reference"      TEXT,
  "sweptAt"        TIMESTAMP(3),
  "sweepReference" TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformFee_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PlatformFee_orderId_key" ON "PlatformFee"("orderId");
CREATE INDEX IF NOT EXISTS "PlatformFee_status_createdAt_idx" ON "PlatformFee"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "PlatformFee_tenantId_idx" ON "PlatformFee"("tenantId");

-- Orders paid before this table existed. Whether real money moved for them is not recorded anywhere, so they are
-- marked "unverified" for operations to check instead of being counted as collected.
INSERT INTO "PlatformFee" ("id","orderId","tenantId","grossAmount","feePercent","feeAmount","merchantAmount","currency","mode","status","reference","createdAt")
SELECT gen_random_uuid()::text, o."id", o."tenantId", o."totalAmount",
  CASE WHEN o."totalAmount" > 0 THEN ROUND(o."seltraFee" * 100 / o."totalAmount", 2) ELSE 0 END,
  o."seltraFee", o."merchantAmount", o."currency", 'unverified', 'unverified', o."paystackRef", o."createdAt"
FROM "Order" o
WHERE o."seltraFee" IS NOT NULL AND o."merchantAmount" IS NOT NULL
ON CONFLICT ("orderId") DO NOTHING;
