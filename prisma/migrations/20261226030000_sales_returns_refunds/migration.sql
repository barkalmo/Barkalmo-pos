ALTER TYPE "SaleStatus" ADD VALUE 'PARTIALLY_REFUNDED';

CREATE TABLE "SaleReturn" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "saleId" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "refundMethod" "PaymentMethod" NOT NULL,
  "refundReference" TEXT,
  "total" DECIMAL(18,2) NOT NULL,
  "processedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleReturn_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaleReturnLine" (
  "id" TEXT NOT NULL,
  "returnId" TEXT NOT NULL,
  "saleLineId" TEXT NOT NULL,
  "quantity" DECIMAL(18,3) NOT NULL,
  "refundAmount" DECIMAL(18,2) NOT NULL,
  CONSTRAINT "SaleReturnLine_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SaleReturnLotAllocation" (
  "id" TEXT NOT NULL,
  "returnLineId" TEXT NOT NULL,
  "lotId" TEXT NOT NULL,
  "quantity" DECIMAL(18,3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleReturnLotAllocation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaleReturn_branchId_reference_key" ON "SaleReturn"("branchId","reference");
CREATE UNIQUE INDEX "SaleReturn_organizationId_idempotencyKey_key" ON "SaleReturn"("organizationId","idempotencyKey");
CREATE INDEX "SaleReturn_organizationId_branchId_createdAt_idx" ON "SaleReturn"("organizationId","branchId","createdAt");
CREATE INDEX "SaleReturn_saleId_createdAt_idx" ON "SaleReturn"("saleId","createdAt");
CREATE UNIQUE INDEX "SaleReturnLine_returnId_saleLineId_key" ON "SaleReturnLine"("returnId","saleLineId");
CREATE INDEX "SaleReturnLine_saleLineId_idx" ON "SaleReturnLine"("saleLineId");
CREATE INDEX "SaleReturnLotAllocation_returnLineId_idx" ON "SaleReturnLotAllocation"("returnLineId");
CREATE INDEX "SaleReturnLotAllocation_lotId_createdAt_idx" ON "SaleReturnLotAllocation"("lotId","createdAt");

ALTER TABLE "SaleReturn" ADD CONSTRAINT "SaleReturn_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SaleReturn" ADD CONSTRAINT "SaleReturn_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturn" ADD CONSTRAINT "SaleReturn_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturn" ADD CONSTRAINT "SaleReturn_processedById_fkey" FOREIGN KEY ("processedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnLine" ADD CONSTRAINT "SaleReturnLine_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "SaleReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SaleReturnLine" ADD CONSTRAINT "SaleReturnLine_saleLineId_fkey" FOREIGN KEY ("saleLineId") REFERENCES "SaleLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleReturnLotAllocation" ADD CONSTRAINT "SaleReturnLotAllocation_returnLineId_fkey" FOREIGN KEY ("returnLineId") REFERENCES "SaleReturnLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SaleReturnLotAllocation" ADD CONSTRAINT "SaleReturnLotAllocation_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "InventoryLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
