CREATE TABLE "EmployeeInvitation" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "invitedById" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeInvitation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmployeeInvitationRole" (
  "id" TEXT NOT NULL,
  "invitationId" TEXT NOT NULL,
  "roleId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeInvitationRole_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmployeeInvitation_tokenHash_key" ON "EmployeeInvitation"("tokenHash");
CREATE INDEX "EmployeeInvitation_organizationId_branchId_createdAt_idx" ON "EmployeeInvitation"("organizationId", "branchId", "createdAt");
CREATE INDEX "EmployeeInvitation_email_expiresAt_idx" ON "EmployeeInvitation"("email", "expiresAt");
CREATE INDEX "EmployeeInvitation_expiresAt_idx" ON "EmployeeInvitation"("expiresAt");
CREATE UNIQUE INDEX "EmployeeInvitationRole_invitationId_roleId_key" ON "EmployeeInvitationRole"("invitationId", "roleId");
CREATE INDEX "EmployeeInvitationRole_roleId_idx" ON "EmployeeInvitationRole"("roleId");

ALTER TABLE "EmployeeInvitation" ADD CONSTRAINT "EmployeeInvitation_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeInvitation" ADD CONSTRAINT "EmployeeInvitation_branchId_fkey"
FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeInvitation" ADD CONSTRAINT "EmployeeInvitation_invitedById_fkey"
FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeInvitationRole" ADD CONSTRAINT "EmployeeInvitationRole_invitationId_fkey"
FOREIGN KEY ("invitationId") REFERENCES "EmployeeInvitation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeInvitationRole" ADD CONSTRAINT "EmployeeInvitationRole_roleId_fkey"
FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;
