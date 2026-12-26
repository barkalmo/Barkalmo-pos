CREATE TABLE "OfflineDeviceCredential" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "lastUsedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OfflineDeviceCredential_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OfflineDeviceCredential_tokenHash_key" ON "OfflineDeviceCredential"("tokenHash");
CREATE INDEX "OfflineDeviceCredential_organizationId_branchId_deviceId_revokedAt_idx"
  ON "OfflineDeviceCredential"("organizationId", "branchId", "deviceId", "revokedAt");
CREATE INDEX "OfflineDeviceCredential_createdById_createdAt_idx"
  ON "OfflineDeviceCredential"("createdById", "createdAt");

ALTER TABLE "OfflineDeviceCredential"
  ADD CONSTRAINT "OfflineDeviceCredential_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Device_organizationId_branchId_id_key" ON "Device"("organizationId", "branchId", "id");
ALTER TABLE "OfflineDeviceCredential"
  ADD CONSTRAINT "OfflineDeviceCredential_branchId_fkey"
  FOREIGN KEY ("organizationId", "branchId") REFERENCES "Branch"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfflineDeviceCredential"
  ADD CONSTRAINT "OfflineDeviceCredential_deviceId_fkey"
  FOREIGN KEY ("organizationId", "branchId", "deviceId") REFERENCES "Device"("organizationId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfflineDeviceCredential"
  ADD CONSTRAINT "OfflineDeviceCredential_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
