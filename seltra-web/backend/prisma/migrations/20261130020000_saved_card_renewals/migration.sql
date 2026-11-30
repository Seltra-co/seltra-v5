ALTER TABLE "Domain"
  ADD COLUMN "cardRenew" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "cardRenewFailures" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "SavedPaymentMethod" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "providerCustomerId" TEXT NOT NULL,
  "methodEnc" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "brand" TEXT,
  "last4" TEXT,
  "expMonth" INTEGER,
  "expYear" INTEGER,
  "isDefault" BOOLEAN NOT NULL DEFAULT true,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SavedPaymentMethod_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SavedPaymentMethod_fingerprint_key" ON "SavedPaymentMethod"("fingerprint");
CREATE INDEX "SavedPaymentMethod_userId_revokedAt_idx" ON "SavedPaymentMethod"("userId", "revokedAt");
