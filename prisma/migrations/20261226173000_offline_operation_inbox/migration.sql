CREATE TABLE "OfflineOperation" (
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL,
  "kind" VARCHAR(40) NOT NULL,
  "digest" VARCHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  "conflictReason" TEXT,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  CONSTRAINT "OfflineOperation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OfflineOperation_operationId_key" ON "OfflineOperation"("operationId");
CREATE INDEX "OfflineOperation_organizationId_branchId_status_receivedAt_idx" ON "OfflineOperation"("organizationId", "branchId", "status", "receivedAt");
CREATE INDEX "OfflineOperation_deviceId_receivedAt_idx" ON "OfflineOperation"("deviceId", "receivedAt");
ALTER TABLE "OfflineOperation" ADD CONSTRAINT "OfflineOperation_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfflineOperation" ADD CONSTRAINT "OfflineOperation_branchId_fkey"
  FOREIGN KEY ("organizationId", "branchId") REFERENCES "Branch"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfflineOperation" ADD CONSTRAINT "OfflineOperation_deviceId_fkey"
  FOREIGN KEY ("organizationId", "branchId", "deviceId") REFERENCES "Device"("organizationId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
