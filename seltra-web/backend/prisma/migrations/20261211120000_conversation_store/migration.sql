-- Each dashboard conversation belongs to one store, and each message records the mode it was sent in
-- (build, plan or chat). Additive only: both columns are nullable, so older rows and older clients keep working.
ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "mode" TEXT;

CREATE INDEX IF NOT EXISTS "Conversation_user_store_updated_idx" ON "Conversation" ("user_id", "store_id", "updated_at" DESC);
