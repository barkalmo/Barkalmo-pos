CREATE TYPE "OrganizationApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "PlatformAdminGrant" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "PlatformAdminGrant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlatformAdminGrant_userId_key" ON "PlatformAdminGrant"("userId");
CREATE INDEX "PlatformAdminGrant_revokedAt_idx" ON "PlatformAdminGrant"("revokedAt");
ALTER TABLE "PlatformAdminGrant" ADD CONSTRAINT "PlatformAdminGrant_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "OrganizationApplication" (
  "id" TEXT NOT NULL,
  "organizationName" TEXT NOT NULL,
  "requestedSlug" TEXT NOT NULL,
  "businessType" TEXT NOT NULL,
  "contactName" TEXT NOT NULL,
  "contactEmail" TEXT NOT NULL,
  "contactPhone" TEXT,
  "country" TEXT NOT NULL,
  "firstBranchName" TEXT NOT NULL,
  "notes" TEXT,
  "status" "OrganizationApplicationStatus" NOT NULL DEFAULT 'PENDING',
  "organizationId" TEXT,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrganizationApplication_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OrganizationApplication_organizationId_key" ON "OrganizationApplication"("organizationId");
CREATE INDEX "OrganizationApplication_status_createdAt_idx" ON "OrganizationApplication"("status", "createdAt");
CREATE INDEX "OrganizationApplication_contactEmail_createdAt_idx" ON "OrganizationApplication"("contactEmail", "createdAt");
ALTER TABLE "OrganizationApplication" ADD CONSTRAINT "OrganizationApplication_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OrganizationApplication" ADD CONSTRAINT "OrganizationApplication_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
