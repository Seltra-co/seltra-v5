ALTER TABLE "DomainOrder"
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'register',
  ADD COLUMN "authCodeEnc" TEXT,
  ADD COLUMN "domainId" TEXT;

ALTER TABLE "Domain"
  ADD COLUMN "zoneId" TEXT,
  ADD COLUMN "hostBindings" JSONB,
  ADD COLUMN "connectAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "connectedAt" TIMESTAMP(3),
  ADD COLUMN "reminderStage" INTEGER,
  ADD COLUMN "renewalPaidUntil" TIMESTAMP(3);

CREATE INDEX "Domain_connection_idx" ON "Domain"("connection");
