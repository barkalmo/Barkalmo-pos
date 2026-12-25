CREATE TABLE "PlatformSecurityEvent" (
  "id" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "targetUserId" TEXT,
  "sessionId" TEXT,
  "action" TEXT NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformSecurityEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlatformSecurityEvent_createdAt_idx" ON "PlatformSecurityEvent"("createdAt");
CREATE INDEX "PlatformSecurityEvent_actorUserId_createdAt_idx" ON "PlatformSecurityEvent"("actorUserId", "createdAt");
CREATE INDEX "PlatformSecurityEvent_targetUserId_createdAt_idx" ON "PlatformSecurityEvent"("targetUserId", "createdAt");
CREATE INDEX "PlatformSecurityEvent_sessionId_idx" ON "PlatformSecurityEvent"("sessionId");

ALTER TABLE "PlatformSecurityEvent"
  ADD CONSTRAINT "PlatformSecurityEvent_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PlatformSecurityEvent_targetUserId_fkey"
    FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
