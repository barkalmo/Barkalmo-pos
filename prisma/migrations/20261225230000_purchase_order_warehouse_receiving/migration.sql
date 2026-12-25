ALTER TABLE "WarehouseLot"
  ADD COLUMN "purchaseOrderId" TEXT,
  ADD COLUMN "purchaseOrderLineId" TEXT,
  ADD COLUMN "supplierId" TEXT;

CREATE INDEX "WarehouseLot_organizationId_purchaseOrderId_purchaseOrderLineId_idx"
  ON "WarehouseLot"("organizationId", "purchaseOrderId", "purchaseOrderLineId");
