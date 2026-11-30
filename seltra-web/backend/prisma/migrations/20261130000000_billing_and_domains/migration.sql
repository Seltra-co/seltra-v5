CREATE TABLE "BillingPolicy" (
  "userId" TEXT NOT NULL,
  "billingExempt" BOOLEAN NOT NULL DEFAULT false,
  "exemptionReason" TEXT,
  "grantPlan" TEXT,
  "grantExpiresAt" TIMESTAMP(3),
  "grantReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingPolicy_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "Subscription" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "period" TEXT NOT NULL DEFAULT 'monthly',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "provider" TEXT NOT NULL,
  "providerCustomerId" TEXT,
  "providerSubscriptionId" TEXT,
  "recurring" BOOLEAN NOT NULL DEFAULT false,
  "currentPeriodStart" TIMESTAMP(3),
  "currentPeriodEnd" TIMESTAMP(3),
  "canceledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Subscription_userId_key" ON "Subscription"("userId");
CREATE INDEX "Subscription_providerSubscriptionId_idx" ON "Subscription"("providerSubscriptionId");
CREATE INDEX "Subscription_status_currentPeriodEnd_idx" ON "Subscription"("status", "currentPeriodEnd");

CREATE TABLE "PaymentAttempt" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "referenceId" TEXT,
  "provider" TEXT NOT NULL,
  "providerCheckoutId" TEXT,
  "providerPaymentId" TEXT,
  "amountMinor" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open',
  "idempotencyKey" TEXT NOT NULL,
  "checkoutUrl" TEXT,
  "expiresAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PaymentAttempt_idempotencyKey_key" ON "PaymentAttempt"("idempotencyKey");
CREATE INDEX "PaymentAttempt_userId_purpose_status_idx" ON "PaymentAttempt"("userId", "purpose", "status");
CREATE INDEX "PaymentAttempt_provider_providerCheckoutId_idx" ON "PaymentAttempt"("provider", "providerCheckoutId");

CREATE TABLE "ProviderEvent" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'received',
  "payload" JSONB NOT NULL,
  "error" TEXT,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  CONSTRAINT "ProviderEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProviderEvent_provider_eventId_key" ON "ProviderEvent"("provider", "eventId");

CREATE TABLE "BillingAuditLog" (
  "id" TEXT NOT NULL,
  "actorId" TEXT,
  "targetId" TEXT,
  "action" TEXT NOT NULL,
  "before" JSONB,
  "after" JSONB,
  "reason" TEXT,
  "requestId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingAuditLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BillingAuditLog_targetId_createdAt_idx" ON "BillingAuditLog"("targetId", "createdAt");

CREATE TABLE "DomainOrder" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "tenantId" TEXT,
  "domain" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'quoted',
  "currency" TEXT NOT NULL,
  "baseMinor" INTEGER NOT NULL,
  "commissionMinor" INTEGER NOT NULL,
  "totalMinor" INTEGER NOT NULL,
  "renewalMinor" INTEGER NOT NULL,
  "years" INTEGER NOT NULL DEFAULT 1,
  "quoteExpiresAt" TIMESTAMP(3) NOT NULL,
  "registrar" TEXT NOT NULL,
  "registrarRef" TEXT,
  "paymentAttemptId" TEXT,
  "contact" JSONB,
  "idempotencyKey" TEXT NOT NULL,
  "failureReason" TEXT,
  "timeline" JSONB NOT NULL DEFAULT '[]',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DomainOrder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DomainOrder_idempotencyKey_key" ON "DomainOrder"("idempotencyKey");
CREATE INDEX "DomainOrder_userId_createdAt_idx" ON "DomainOrder"("userId", "createdAt");
CREATE INDEX "DomainOrder_status_idx" ON "DomainOrder"("status");

CREATE TABLE "Domain" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "tenantId" TEXT,
  "hostname" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active',
  "connection" TEXT NOT NULL DEFAULT 'not_connected',
  "connectionDetail" TEXT,
  "registrar" TEXT NOT NULL,
  "registrarRef" TEXT,
  "orderId" TEXT,
  "expiresAt" TIMESTAMP(3),
  "autoRenew" BOOLEAN NOT NULL DEFAULT false,
  "renewalMinor" INTEGER,
  "currency" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Domain_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Domain_hostname_key" ON "Domain"("hostname");
CREATE INDEX "Domain_userId_idx" ON "Domain"("userId");
CREATE INDEX "Domain_tenantId_idx" ON "Domain"("tenantId");
