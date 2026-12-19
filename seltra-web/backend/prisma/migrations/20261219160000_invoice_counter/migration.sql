-- A store's invoice numbers only go up. Deleting an invoice must not hand its number to the next one, because the
-- customer already holds a document with that number. Additive; the previous release ignores the column.
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "invoiceCounter" INTEGER NOT NULL DEFAULT 0;

UPDATE "Tenant" t SET "invoiceCounter" = COALESCE((
  SELECT MAX(NULLIF(regexp_replace(i."number", '\D', '', 'g'), '')::int) FROM "Invoice" i WHERE i."tenantId" = t."id"
), 0);
