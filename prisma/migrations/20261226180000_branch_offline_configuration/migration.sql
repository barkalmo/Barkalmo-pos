CREATE TABLE "BranchOfflineConfiguration" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "storageMode" VARCHAR(16) NOT NULL DEFAULT 'DEVICE',
  "branchServerUrl" TEXT,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BranchOfflineConfiguration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BranchOfflineConfiguration_organizationId_branchId_key"
  ON "BranchOfflineConfiguration"("organizationId", "branchId");
CREATE INDEX "BranchOfflineConfiguration_updatedById_updatedAt_idx"
  ON "BranchOfflineConfiguration"("updatedById", "updatedAt");
ALTER TABLE "BranchOfflineConfiguration" ADD CONSTRAINT "BranchOfflineConfiguration_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BranchOfflineConfiguration" ADD CONSTRAINT "BranchOfflineConfiguration_branchId_fkey"
  FOREIGN KEY ("organizationId", "branchId") REFERENCES "Branch"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BranchOfflineConfiguration" ADD CONSTRAINT "BranchOfflineConfiguration_updatedById_fkey"
  FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
