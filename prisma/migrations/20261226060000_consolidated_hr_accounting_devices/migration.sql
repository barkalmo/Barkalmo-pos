CREATE TYPE "PayrollRunStatus" AS ENUM ('DRAFT', 'APPROVED', 'PAID', 'VOIDED');
CREATE TYPE "AccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');
CREATE TYPE "JournalEntryStatus" AS ENUM ('POSTED', 'VOIDED');
CREATE TYPE "DeviceStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'REVOKED');

CREATE TABLE "LeavePolicy" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "leaveType" VARCHAR(40) NOT NULL,
  "annualDays" DECIMAL(6,2) NOT NULL, "carryoverDays" DECIMAL(6,2) NOT NULL DEFAULT 0,
  "paid" BOOLEAN NOT NULL DEFAULT true, "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LeavePolicy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeavePolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "LeavePolicy_organizationId_leaveType_key" ON "LeavePolicy"("organizationId","leaveType");
CREATE INDEX "LeavePolicy_organizationId_active_idx" ON "LeavePolicy"("organizationId","active");

CREATE TABLE "EmployeePayProfile" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "membershipId" TEXT NOT NULL,
  "baseSalary" DECIMAL(18,2) NOT NULL, "fixedAllowance" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "standardDeduction" DECIMAL(18,2) NOT NULL DEFAULT 0, "currencyCode" VARCHAR(3) NOT NULL,
  "payFrequency" VARCHAR(20) NOT NULL DEFAULT 'MONTHLY', "effectiveFrom" DATE NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "EmployeePayProfile_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeePayProfile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeePayProfile_membership_fkey" FOREIGN KEY ("organizationId","membershipId") REFERENCES "Membership"("organizationId","id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EmployeePayProfile_organizationId_membershipId_key" ON "EmployeePayProfile"("organizationId","membershipId");
CREATE INDEX "EmployeePayProfile_organizationId_active_idx" ON "EmployeePayProfile"("organizationId","active");

CREATE TABLE "PayrollRun" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "branchId" TEXT NOT NULL,
  "periodStart" DATE NOT NULL, "periodEnd" DATE NOT NULL, "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
  "currencyCode" VARCHAR(3) NOT NULL, "totalGross" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "totalDeductions" DECIMAL(18,2) NOT NULL DEFAULT 0, "totalNet" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "createdById" TEXT NOT NULL, "approvedById" TEXT, "approvedAt" TIMESTAMP(3),
  "paidById" TEXT, "paidAt" TIMESTAMP(3), "paymentReference" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PayrollRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PayrollRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PayrollRun_branch_fkey" FOREIGN KEY ("organizationId","branchId") REFERENCES "Branch"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PayrollRun_organizationId_branchId_periodStart_periodEnd_key" ON "PayrollRun"("organizationId","branchId","periodStart","periodEnd");
CREATE INDEX "PayrollRun_organizationId_branchId_status_periodStart_idx" ON "PayrollRun"("organizationId","branchId","status","periodStart");

CREATE TABLE "PayrollLine" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "payrollRunId" TEXT NOT NULL,
  "membershipId" TEXT NOT NULL, "baseSalary" DECIMAL(18,2) NOT NULL,
  "allowance" DECIMAL(18,2) NOT NULL DEFAULT 0, "deductions" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "grossPay" DECIMAL(18,2) NOT NULL, "netPay" DECIMAL(18,2) NOT NULL, "note" TEXT,
  CONSTRAINT "PayrollLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PayrollLine_payrollRun_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PayrollLine_membership_fkey" FOREIGN KEY ("organizationId","membershipId") REFERENCES "Membership"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PayrollLine_payrollRunId_membershipId_key" ON "PayrollLine"("payrollRunId","membershipId");
CREATE INDEX "PayrollLine_organizationId_membershipId_idx" ON "PayrollLine"("organizationId","membershipId");

CREATE TABLE "Account" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "code" VARCHAR(20) NOT NULL,
  "name" VARCHAR(100) NOT NULL, "type" "AccountType" NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Account_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Account_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Account_organizationId_code_key" ON "Account"("organizationId","code");
CREATE UNIQUE INDEX "Account_organizationId_id_key" ON "Account"("organizationId","id");
CREATE INDEX "Account_organizationId_type_active_idx" ON "Account"("organizationId","type","active");

CREATE TABLE "JournalEntry" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "branchId" TEXT NOT NULL,
  "reference" VARCHAR(80) NOT NULL, "description" VARCHAR(500) NOT NULL, "entryDate" DATE NOT NULL,
  "status" "JournalEntryStatus" NOT NULL DEFAULT 'POSTED', "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "JournalEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "JournalEntry_branch_fkey" FOREIGN KEY ("organizationId","branchId") REFERENCES "Branch"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "JournalEntry_organizationId_reference_key" ON "JournalEntry"("organizationId","reference");
CREATE INDEX "JournalEntry_organizationId_branchId_entryDate_idx" ON "JournalEntry"("organizationId","branchId","entryDate");

CREATE TABLE "JournalLine" (
  "id" TEXT NOT NULL, "journalEntryId" TEXT NOT NULL, "accountId" TEXT NOT NULL,
  "description" VARCHAR(240), "debit" DECIMAL(18,2) NOT NULL DEFAULT 0, "credit" DECIMAL(18,2) NOT NULL DEFAULT 0,
  CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "JournalLine_journalEntry_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "JournalLine_account_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "JournalLine_accountId_idx" ON "JournalLine"("accountId");

CREATE TABLE "Device" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "branchId" TEXT NOT NULL,
  "name" VARCHAR(100) NOT NULL, "deviceType" VARCHAR(40) NOT NULL, "serialNumber" VARCHAR(120),
  "status" "DeviceStatus" NOT NULL DEFAULT 'ACTIVE', "lastSeenAt" TIMESTAMP(3),
  "registeredById" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "Device_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Device_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Device_branch_fkey" FOREIGN KEY ("organizationId","branchId") REFERENCES "Branch"("organizationId","id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Device_organizationId_serialNumber_key" ON "Device"("organizationId","serialNumber");
CREATE INDEX "Device_organizationId_branchId_status_idx" ON "Device"("organizationId","branchId","status");

ALTER TABLE "PayrollLine" ADD COLUMN "unpaidLeaveDays" DECIMAL(6,2) NOT NULL DEFAULT 0;
ALTER TABLE "PayrollLine" ADD COLUMN "unpaidLeaveDeduction" DECIMAL(18,2) NOT NULL DEFAULT 0;

INSERT INTO "Permission" ("id","code","description","createdAt") VALUES
  ('perm-payroll-read','payroll.read','View branch payroll profiles and payroll runs',CURRENT_TIMESTAMP),
  ('perm-payroll-manage','payroll.manage','Manage employee pay profiles and payroll runs',CURRENT_TIMESTAMP),
  ('perm-payroll-approve','payroll.approve','Approve and mark payroll runs paid',CURRENT_TIMESTAMP),
  ('perm-accounting-read','accounting.read','View chart of accounts and journal entries',CURRENT_TIMESTAMP),
  ('perm-accounting-manage','accounting.manage','Manage accounts and post balanced journal entries',CURRENT_TIMESTAMP),
  ('perm-devices-read','devices.read','View registered branch devices',CURRENT_TIMESTAMP),
  ('perm-devices-manage','devices.manage','Register and manage branch devices',CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO UPDATE SET "description"=EXCLUDED."description";

INSERT INTO "RolePermission" ("id","roleId","permissionId","createdAt")
SELECT 'grant-' || md5(r."id" || ':' || p."id"), r."id", p."id", CURRENT_TIMESTAMP
FROM "Role" r JOIN "Permission" p ON p."code" IN ('payroll.read','payroll.manage','payroll.approve','accounting.read','accounting.manage','devices.read','devices.manage')
WHERE r."key"='owner'
ON CONFLICT ("roleId","permissionId") DO NOTHING;

ALTER TABLE "OnlineOrder" ADD COLUMN "paymentMethod" "PaymentMethod";
