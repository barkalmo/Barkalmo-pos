ALTER TABLE "EmployeePayProfile"
  ADD COLUMN "employeeCategory" VARCHAR(40) NOT NULL DEFAULT 'GENERAL';

CREATE TABLE "EmployeePayPolicyTemplate" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "categoryKey" VARCHAR(40) NOT NULL,
  "categoryName" VARCHAR(100) NOT NULL,
  "payBasis" VARCHAR(20) NOT NULL DEFAULT 'FIXED_MONTHLY',
  "restDayPayTreatment" VARCHAR(20) NOT NULL DEFAULT 'UNPAID',
  "restDayPaidHours" DECIMAL(5,2) NOT NULL DEFAULT 8,
  "active" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdById" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeePayPolicyTemplate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeePayPolicyTemplate_org_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EmployeePayPolicyTemplate_payBasis_check" CHECK ("payBasis" IN ('FIXED_MONTHLY', 'DAILY', 'HOURLY')),
  CONSTRAINT "EmployeePayPolicyTemplate_restDayTreatment_check" CHECK ("restDayPayTreatment" IN ('PAID', 'UNPAID')),
  CONSTRAINT "EmployeePayPolicyTemplate_paidHours_check" CHECK ("restDayPaidHours" >= 0 AND "restDayPaidHours" <= 24)
);

CREATE UNIQUE INDEX "EmployeePayPolicyTemplate_org_category_key" ON "EmployeePayPolicyTemplate"("organizationId", "categoryKey");
CREATE INDEX "EmployeePayPolicyTemplate_org_active_idx" ON "EmployeePayPolicyTemplate"("organizationId", "active");
