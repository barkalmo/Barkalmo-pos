CREATE TABLE "PaystackConfiguration" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "publicKey" VARCHAR(300) NOT NULL,
  "secretKeyCiphertext" TEXT NOT NULL,
  "webhookSecretCiphertext" TEXT,
  "environment" VARCHAR(12) NOT NULL DEFAULT 'TEST',
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaystackConfiguration_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaystackConfiguration_environment_check" CHECK ("environment" IN ('TEST','LIVE'))
);
CREATE UNIQUE INDEX "PaystackConfiguration_organizationId_key" ON "PaystackConfiguration"("organizationId");
CREATE INDEX "PaystackConfiguration_enabled_idx" ON "PaystackConfiguration"("enabled");
ALTER TABLE "PaystackConfiguration" ADD CONSTRAINT "PaystackConfiguration_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
