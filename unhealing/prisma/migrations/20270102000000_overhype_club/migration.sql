-- Additive only. Existing guild configuration and moderation data are untouched.
CREATE TABLE "OhState" (
  "guildId" TEXT NOT NULL, "kind" TEXT NOT NULL, "key" TEXT NOT NULL,
  "data" JSONB NOT NULL, "version" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OhState_pkey" PRIMARY KEY ("guildId", "kind", "key")
);
CREATE INDEX "OhState_kind_updatedAt_idx" ON "OhState"("kind", "updatedAt");
CREATE TABLE "OhLog" (
  "id" TEXT NOT NULL, "guildId" TEXT NOT NULL, "kind" TEXT NOT NULL,
  "subject" TEXT, "actor" TEXT, "channel" TEXT, "summary" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OhLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OhLog_guildId_createdAt_idx" ON "OhLog"("guildId", "createdAt");
CREATE INDEX "OhLog_guildId_kind_createdAt_idx" ON "OhLog"("guildId", "kind", "createdAt");
