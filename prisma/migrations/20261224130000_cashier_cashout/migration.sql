CREATE TABLE "CashierShift" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "cashierUserId" TEXT NOT NULL,
  "openedById" TEXT NOT NULL,
  "closedById" TEXT,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "openingFloat" DECIMAL(18,2) NOT NULL,
  "countedCash" DECIMAL(18,2),
  "expectedCash" DECIMAL(18,2),
  "variance" DECIMAL(18,2),
  "openingNote" TEXT,
  "closingNote" TEXT,
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CashierShift_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "CashMovement" (
  "id" TEXT NOT NULL,
  "shiftId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "reference" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CashMovement_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "Sale" ADD COLUMN "cashierShiftId" TEXT;
CREATE INDEX "CashierShift_organizationId_branchId_status_openedAt_idx" ON "CashierShift"("organizationId","branchId","status","openedAt");
CREATE INDEX "CashierShift_cashierUserId_status_idx" ON "CashierShift"("cashierUserId","status");
CREATE UNIQUE INDEX "CashierShift_one_open_per_cashier_branch" ON "CashierShift"("branchId","cashierUserId") WHERE "status" = 'OPEN';
CREATE INDEX "CashMovement_shiftId_createdAt_idx" ON "CashMovement"("shiftId","createdAt");
CREATE INDEX "Sale_cashierShiftId_createdAt_idx" ON "Sale"("cashierShiftId","createdAt");
ALTER TABLE "CashierShift" ADD CONSTRAINT "CashierShift_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CashierShift" ADD CONSTRAINT "CashierShift_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CashierShift" ADD CONSTRAINT "CashierShift_cashierUserId_fkey" FOREIGN KEY ("cashierUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CashierShift" ADD CONSTRAINT "CashierShift_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "CashierShift"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_cashierShiftId_fkey" FOREIGN KEY ("cashierShiftId") REFERENCES "CashierShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;
