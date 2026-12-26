CREATE TABLE "PlatformPaymentProvider" (
  "provider" VARCHAR(20) NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformPaymentProvider_pkey" PRIMARY KEY ("provider"),
  CONSTRAINT "PlatformPaymentProvider_provider_check" CHECK ("provider" IN ('MPESA', 'PAYSTACK'))
);
CREATE INDEX "PlatformPaymentProvider_enabled_idx" ON "PlatformPaymentProvider"("enabled");

CREATE TABLE "PlatformAdminAuditEvent" (
  "id" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "action" VARCHAR(120) NOT NULL,
  "entityType" VARCHAR(80) NOT NULL,
  "entityId" VARCHAR(120),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformAdminAuditEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PlatformAdminAuditEvent_actorUserId_createdAt_idx" ON "PlatformAdminAuditEvent"("actorUserId", "createdAt");
CREATE INDEX "PlatformAdminAuditEvent_entityType_entityId_idx" ON "PlatformAdminAuditEvent"("entityType", "entityId");

-- Both providers are available by default; platform administrators can disable either.
INSERT INTO "PlatformPaymentProvider" ("provider", "enabled", "updatedById", "updatedAt")
VALUES ('MPESA', true, 'system-migration', CURRENT_TIMESTAMP),
       ('PAYSTACK', true, 'system-migration', CURRENT_TIMESTAMP);
