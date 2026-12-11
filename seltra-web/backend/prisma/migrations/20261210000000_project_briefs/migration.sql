-- Project Brief versions (Plan directions and the Plan -> Build hand-off). Additive only: a new table, nothing existing changes.
CREATE TABLE "project_briefs" (
    "id" TEXT NOT NULL,
    "tenantAppId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "content" JSONB NOT NULL,
    "createdBy" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "approvedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_briefs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "project_briefs_tenantAppId_version_key" ON "project_briefs"("tenantAppId", "version");
CREATE INDEX "project_briefs_tenantAppId_status_idx" ON "project_briefs"("tenantAppId", "status");

ALTER TABLE "project_briefs" ADD CONSTRAINT "project_briefs_tenantAppId_fkey" FOREIGN KEY ("tenantAppId") REFERENCES "TenantApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
