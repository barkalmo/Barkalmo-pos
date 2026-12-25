ALTER TYPE "WarehouseMovementType" ADD VALUE 'COUNT_VARIANCE';

CREATE TABLE "WarehouseCountSession" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "status" "InventoryCountStatus" NOT NULL DEFAULT 'COUNTING',
  "note" TEXT,
  "createdById" TEXT NOT NULL,
  "approvedById" TEXT,
  "submittedAt" TIMESTAMP(3),
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WarehouseCountSession_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WarehouseCountLine" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "warehouseLotId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "lotCode" TEXT NOT NULL,
  "expectedQuantity" DECIMAL(18,3) NOT NULL,
  "countedQuantity" DECIMAL(18,3),
  "variance" DECIMAL(18,3),
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WarehouseCountLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WarehouseCountSession_organizationId_id_key" ON "WarehouseCountSession"("organizationId", "id");
CREATE UNIQUE INDEX "WarehouseCountSession_warehouseId_reference_key" ON "WarehouseCountSession"("warehouseId", "reference");
CREATE INDEX "WarehouseCountSession_organizationId_warehouseId_status_createdAt_idx" ON "WarehouseCountSession"("organizationId", "warehouseId", "status", "createdAt");
CREATE UNIQUE INDEX "WarehouseCountLine_sessionId_warehouseLotId_key" ON "WarehouseCountLine"("sessionId", "warehouseLotId");
CREATE INDEX "WarehouseCountLine_organizationId_productId_idx" ON "WarehouseCountLine"("organizationId", "productId");

ALTER TABLE "WarehouseCountSession" ADD CONSTRAINT "WarehouseCountSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WarehouseCountSession" ADD CONSTRAINT "WarehouseCountSession_organizationId_warehouseId_fkey" FOREIGN KEY ("organizationId", "warehouseId") REFERENCES "Warehouse"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseCountSession" ADD CONSTRAINT "WarehouseCountSession_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseCountSession" ADD CONSTRAINT "WarehouseCountSession_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseCountLine" ADD CONSTRAINT "WarehouseCountLine_organizationId_sessionId_fkey" FOREIGN KEY ("organizationId", "sessionId") REFERENCES "WarehouseCountSession"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WarehouseCountLine" ADD CONSTRAINT "WarehouseCountLine_warehouseLotId_fkey" FOREIGN KEY ("warehouseLotId") REFERENCES "WarehouseLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseCountLine" ADD CONSTRAINT "WarehouseCountLine_organizationId_productId_fkey" FOREIGN KEY ("organizationId", "productId") REFERENCES "Product"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
