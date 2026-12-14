-- How a store charges for delivery, and the delivery charge recorded on each order. Additive: both nullable.
ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "deliveryRules" JSONB;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "shippingFee" DECIMAL(10,2);
