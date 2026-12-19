-- The payment reference of an order was stored in a column called "paystackRef", but it holds every provider's reference
-- (checkouts on Moolre are "sf_<hex>"). Add a provider-neutral "paymentRef" and a "provider" column, and make a reference
-- belong to one order only. Additive and safe to run while the previous release is still serving: the old column stays,
-- and a trigger copies anything the previous release writes there into "paymentRef".

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "paymentRef" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "provider" TEXT;

UPDATE "Order" SET "paymentRef" = "paystackRef" WHERE "paymentRef" IS NULL AND "paystackRef" IS NOT NULL;
-- Only what the reference itself proves: storefront checkouts ("sf_") run on Moolre. Older references are left unlabelled.
UPDATE "Order" SET "provider" = 'moolre' WHERE "provider" IS NULL AND "paymentRef" LIKE 'sf\_%';

CREATE OR REPLACE FUNCTION "order_sync_payment_ref"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."paymentRef" IS NULL AND NEW."paystackRef" IS NOT NULL THEN
    NEW."paymentRef" := NEW."paystackRef";
  END IF;
  IF NEW."provider" IS NULL AND NEW."paymentRef" LIKE 'sf\_%' THEN
    NEW."provider" := 'moolre';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS "order_sync_payment_ref_trigger" ON "Order";
CREATE TRIGGER "order_sync_payment_ref_trigger" BEFORE INSERT OR UPDATE ON "Order"
  FOR EACH ROW EXECUTE FUNCTION "order_sync_payment_ref"();

-- One order per payment reference. Postgres lets many rows have no reference. If duplicates already exist, do not fail the
-- release: keep a plain index so lookups are fast, and say so in the log; the duplicates must be resolved by hand first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Order" WHERE "paymentRef" IS NOT NULL GROUP BY "paymentRef" HAVING COUNT(*) > 1) THEN
    RAISE WARNING 'Order_paymentRef_key NOT created: some payment references belong to more than one order. Resolve them, then CREATE UNIQUE INDEX "Order_paymentRef_key" ON "Order"("paymentRef").';
    CREATE INDEX IF NOT EXISTS "Order_paymentRef_idx" ON "Order"("paymentRef");
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "Order_paymentRef_key" ON "Order"("paymentRef");
  END IF;
END
$$;
