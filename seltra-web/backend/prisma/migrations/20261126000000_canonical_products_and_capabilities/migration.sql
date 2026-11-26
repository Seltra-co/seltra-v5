-- Additive only: no column is dropped or retyped, so v4 stores/products keep working.

-- Project capability declaration + provisioning mirror (no secrets are stored here).
ALTER TABLE "TenantApp" ADD COLUMN "capabilities" JSONB;
ALTER TABLE "TenantApp" ADD COLUMN "capabilitiesVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "TenantApp" ADD COLUMN "servicesStatus" TEXT NOT NULL DEFAULT 'NOT_REQUIRED';
ALTER TABLE "TenantApp" ADD COLUMN "servicesErrorCode" TEXT;

-- Canonical product model.
ALTER TABLE "Product" ADD COLUMN "slug" TEXT;
ALTER TABLE "Product" ADD COLUMN "compareAtPrice" DECIMAL(10,2);
ALTER TABLE "Product" ADD COLUMN "quantity" INTEGER;
ALTER TABLE "Product" ADD COLUMN "trackInventory" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Product" ADD COLUMN "weightGrams" INTEGER;
ALTER TABLE "Product" ADD COLUMN "seoTitle" TEXT;
ALTER TABLE "Product" ADD COLUMN "seoDescription" TEXT;
ALTER TABLE "Product" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'merchant';
ALTER TABLE "Product" ADD COLUMN "manualFields" JSONB;
ALTER TABLE "Product" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "ProductImage" ADD COLUMN "alt" TEXT;
ALTER TABLE "ProductImage" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "ProductVariant" ADD COLUMN "sku" TEXT;
ALTER TABLE "ProductVariant" ADD COLUMN "price" DECIMAL(10,2);
ALTER TABLE "ProductVariant" ADD COLUMN "quantity" INTEGER;

-- Stable slugs for existing rows (id suffix guarantees per-tenant uniqueness).
UPDATE "Product"
SET "slug" = left(trim(both '-' from regexp_replace(lower("name"), '[^a-z0-9]+', '-', 'g')), 60) || '-' || left("id", 6)
WHERE "slug" IS NULL;

CREATE UNIQUE INDEX "Product_tenantId_slug_key" ON "Product"("tenantId", "slug");
CREATE INDEX "Product_tenantId_status_idx" ON "Product"("tenantId", "status");
