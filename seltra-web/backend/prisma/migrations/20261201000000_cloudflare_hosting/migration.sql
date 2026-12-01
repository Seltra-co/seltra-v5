-- Provider-neutral hosting fields. Additive only: existing Vercel rows keep provider = 'vercel' and their
-- vercel* columns; Cloudflare deployments record the immutable R2 artifact instead of a provider origin.
ALTER TABLE "Deployment" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'vercel';
ALTER TABLE "Deployment" ADD COLUMN "artifactKey" TEXT;
ALTER TABLE "Deployment" ADD COLUMN "artifactChecksum" TEXT;
ALTER TABLE "Deployment" ADD COLUMN "artifactFiles" INTEGER;
ALTER TABLE "Deployment" ADD COLUMN "artifactBytes" INTEGER;
