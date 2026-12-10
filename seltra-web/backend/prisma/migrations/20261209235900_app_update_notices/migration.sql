-- Dashboard notices for platform updates that reach a live store only after the merchant publishes.
CREATE TABLE "app_update_notices" (
    "id" TEXT NOT NULL,
    "tenantAppId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceSha" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dismissedAt" TIMESTAMP(3),

    CONSTRAINT "app_update_notices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "app_update_notices_tenantAppId_kind_key" ON "app_update_notices"("tenantAppId", "kind");

ALTER TABLE "app_update_notices" ADD CONSTRAINT "app_update_notices_tenantAppId_fkey" FOREIGN KEY ("tenantAppId") REFERENCES "TenantApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seltra Payments (Moolre) for the stores that sell. Each app's saved source on GitHub gained one fast-forward
-- commit on top of the revision recorded here. Record the new revision so the next sandbox restores it and the
-- next save or publish builds on it, but ONLY where the recorded revision is still exactly the parent: an app the
-- merchant saved since then is left untouched. Each app moved gets a dashboard notice asking to publish.
WITH patch("repo", "parentSha", "patchSha") AS (
  VALUES
    ('Seltra-Cloud/seltra-2d8e2da64c47-app1', 'a150f7f1ddb5803cf3d24a21a7f58247b61eed09', '599b9772e8f0d2e1ea751dbb5bfa5b87ee881fcc'),
    ('Seltra-Cloud/seltra-4a70dbe4de16-app1', 'c5ad41d62b0b033f917053c9d68872bbac9a2f4b', 'a07bd3ebf893d5f159e720ca944352ca175d8982'),
    ('Seltra-Cloud/seltra-7e53ebf88bf9-app1', '32b70e20d7ce77703b87719385be8e20fe856b74', '8e605b98678a6e687b3344b40bf4d34917503cc8'),
    ('Seltra-Cloud/seltra-c7842a3201d4-app1', 'a4f0865def81777c532a74f80e95e73b1a6a99dc', '9be190262499d21a80029a0a9fb229a1c6787f8a'),
    ('Seltra-Cloud/seltra-d4751e667db0-app1', 'efcd43a9d5c00469226683fa8100a37f7c9ceead', 'b04c36f13b92ddefb1b47f285135dbc1056a0559'),
    ('Seltra-Cloud/seltra-f68e366013b2-app1', '194f80b716315447a80284639e4c7a0a77e7bbe6', 'cc3b80f6e352cf8910420dfbf61344a8e2b8554a'),
    ('Seltra-Cloud/seltra-f92d86492e3a-app1', '3e512a921bf3051d2287df27ed0061fcd9472e3a', 'ec9d76fb34a03200e920abe9b28026f398296b49'),
    ('Seltra-Cloud/seltra-fc256ca0537f-app1', '2643090876531af8e70c9c26ead6767a69e1a085', 'bbc480a0ddc455bb2b27cff12918f74e2f96624d')
),
moved AS (
  UPDATE "TenantApp" AS app
  SET "lastPushedSha" = patch."patchSha", "lastPushedAt" = CURRENT_TIMESTAMP
  FROM patch
  WHERE app."githubRepoFullName" = patch."repo" AND app."lastPushedSha" = patch."parentSha"
  RETURNING app."id", patch."patchSha"
)
INSERT INTO "app_update_notices" ("id", "tenantAppId", "kind", "sourceSha")
SELECT gen_random_uuid()::text, moved."id", 'payments_moolre', moved."patchSha" FROM moved
ON CONFLICT ("tenantAppId", "kind") DO NOTHING;
