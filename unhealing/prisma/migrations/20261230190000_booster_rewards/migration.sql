-- Additive migration. Existing moderation, ticket, welcome and music data is untouched.
CREATE TABLE "BoosterConfig" (
    "guildId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "panelChannelId" TEXT NOT NULL,
    "panelMessageId" TEXT NOT NULL,
    CONSTRAINT "BoosterConfig_pkey" PRIMARY KEY ("guildId")
);
CREATE TABLE "BoosterReward" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceMessageId" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "codeHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "roleId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BoosterReward_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "BoosterRequest" (
    "id" TEXT NOT NULL,
    "rewardId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT,
    "color" INTEGER,
    "iconKind" TEXT NOT NULL DEFAULT 'none',
    "iconValue" TEXT,
    "reviewedBy" TEXT,
    "reviewReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BoosterRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BoosterReward_codeHash_key" ON "BoosterReward"("codeHash");
CREATE UNIQUE INDEX "BoosterReward_roleId_key" ON "BoosterReward"("roleId");
CREATE UNIQUE INDEX "BoosterReward_guildId_sourceMessageId_ordinal_key" ON "BoosterReward"("guildId", "sourceMessageId", "ordinal");
CREATE INDEX "BoosterReward_guildId_userId_status_idx" ON "BoosterReward"("guildId", "userId", "status");
CREATE UNIQUE INDEX "BoosterRequest_ticketId_key" ON "BoosterRequest"("ticketId");
CREATE INDEX "BoosterRequest_guildId_userId_status_idx" ON "BoosterRequest"("guildId", "userId", "status");
CREATE INDEX "BoosterRequest_rewardId_status_idx" ON "BoosterRequest"("rewardId", "status");
ALTER TABLE "BoosterRequest" ADD CONSTRAINT "BoosterRequest_rewardId_fkey" FOREIGN KEY ("rewardId") REFERENCES "BoosterReward"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
