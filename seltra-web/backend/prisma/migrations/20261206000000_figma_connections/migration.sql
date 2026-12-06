-- Per-merchant Figma sign-in for design import. Additive only: a new table, nothing existing changes.
CREATE TABLE "figma_connections" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "figmaUserId" TEXT NOT NULL,
    "handle" TEXT,
    "accessTokenSealed" TEXT NOT NULL,
    "refreshTokenSealed" TEXT NOT NULL,
    "accessTokenExpiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "figma_connections_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "figma_connections_userId_key" ON "figma_connections"("userId");

ALTER TABLE "figma_connections" ADD CONSTRAINT "figma_connections_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
