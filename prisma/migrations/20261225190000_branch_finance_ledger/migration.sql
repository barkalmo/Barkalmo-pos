CREATE TYPE "FinanceEntryType" AS ENUM ('EXPENSE', 'INCOME');

CREATE TABLE "FinanceEntry" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "type" "FinanceEntryType" NOT NULL,
  "category" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "paymentMethod" "PaymentMethod" NOT NULL,
  "reference" TEXT,
  "entryDate" DATE NOT NULL,
  "createdById" TEXT NOT NULL,
  "voidedById" TEXT,
  "voidedAt" TIMESTAMP(3),
  "voidReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FinanceEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FinanceEntry_organizationId_id_key" ON "FinanceEntry"("organizationId", "id");
CREATE INDEX "FinanceEntry_organizationId_branchId_entryDate_idx" ON "FinanceEntry"("organizationId", "branchId", "entryDate");
CREATE INDEX "FinanceEntry_organizationId_branchId_type_entryDate_idx" ON "FinanceEntry"("organizationId", "branchId", "type", "entryDate");
CREATE INDEX "FinanceEntry_createdById_createdAt_idx" ON "FinanceEntry"("createdById", "createdAt");

ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_organizationId_branchId_fkey" FOREIGN KEY ("organizationId", "branchId") REFERENCES "Branch"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
