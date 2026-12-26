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

-- Both providers are available by default; platform administrators can disable either.
INSERT INTO "PlatformPaymentProvider" ("provider", "enabled", "updatedById", "updatedAt")
VALUES ('MPESA', true, 'system-migration', CURRENT_TIMESTAMP),
       ('PAYSTACK', true, 'system-migration', CURRENT_TIMESTAMP);
