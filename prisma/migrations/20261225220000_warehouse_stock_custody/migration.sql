CREATE TYPE "WarehouseMovementType" AS ENUM ('RECEIPT', 'DISPATCH');

CREATE TABLE "Warehouse" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "status" "RecordStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Warehouse_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "WarehouseBalance" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "quantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WarehouseBalance_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "WarehouseLot" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "lotCode" TEXT NOT NULL,
  "sourceLotCode" TEXT,
  "expiryDate" TIMESTAMP(3),
  "receivedQuantity" DECIMAL(18,3) NOT NULL,
  "remainingQuantity" DECIMAL(18,3) NOT NULL,
  "unitCost" DECIMAL(18,2),
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WarehouseLot_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "WarehouseMovement" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "type" "WarehouseMovementType" NOT NULL,
  "quantity" DECIMAL(18,3) NOT NULL,
  "reference" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "note" TEXT,
  "inventoryMovementId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WarehouseMovement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Warehouse_organizationId_id_key" ON "Warehouse"("organizationId","id");
CREATE UNIQUE INDEX "Warehouse_organizationId_code_key" ON "Warehouse"("organizationId","code");
CREATE INDEX "Warehouse_organizationId_branchId_status_idx" ON "Warehouse"("organizationId","branchId","status");
CREATE UNIQUE INDEX "WarehouseBalance_warehouseId_productId_key" ON "WarehouseBalance"("warehouseId","productId");
CREATE INDEX "WarehouseBalance_organizationId_productId_idx" ON "WarehouseBalance"("organizationId","productId");
CREATE UNIQUE INDEX "WarehouseLot_warehouseId_productId_lotCode_key" ON "WarehouseLot"("warehouseId","productId","lotCode");
CREATE INDEX "WarehouseLot_organizationId_warehouseId_productId_expiryDate_remainingQuantity_idx" ON "WarehouseLot"("organizationId","warehouseId","productId","expiryDate","remainingQuantity");
CREATE UNIQUE INDEX "WarehouseMovement_organizationId_idempotencyKey_key" ON "WarehouseMovement"("organizationId","idempotencyKey");
CREATE INDEX "WarehouseMovement_organizationId_warehouseId_createdAt_idx" ON "WarehouseMovement"("organizationId","warehouseId","createdAt");
CREATE INDEX "WarehouseMovement_organizationId_productId_createdAt_idx" ON "WarehouseMovement"("organizationId","productId","createdAt");

ALTER TABLE "Warehouse" ADD CONSTRAINT "Warehouse_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Warehouse" ADD CONSTRAINT "Warehouse_organizationId_branchId_fkey" FOREIGN KEY ("organizationId","branchId") REFERENCES "Branch"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseBalance" ADD CONSTRAINT "WarehouseBalance_organizationId_warehouseId_fkey" FOREIGN KEY ("organizationId","warehouseId") REFERENCES "Warehouse"("organizationId","id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WarehouseBalance" ADD CONSTRAINT "WarehouseBalance_organizationId_productId_fkey" FOREIGN KEY ("organizationId","productId") REFERENCES "Product"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseLot" ADD CONSTRAINT "WarehouseLot_organizationId_warehouseId_fkey" FOREIGN KEY ("organizationId","warehouseId") REFERENCES "Warehouse"("organizationId","id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WarehouseLot" ADD CONSTRAINT "WarehouseLot_organizationId_productId_fkey" FOREIGN KEY ("organizationId","productId") REFERENCES "Product"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseMovement" ADD CONSTRAINT "WarehouseMovement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WarehouseMovement" ADD CONSTRAINT "WarehouseMovement_organizationId_warehouseId_fkey" FOREIGN KEY ("organizationId","warehouseId") REFERENCES "Warehouse"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseMovement" ADD CONSTRAINT "WarehouseMovement_organizationId_productId_fkey" FOREIGN KEY ("organizationId","productId") REFERENCES "Product"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WarehouseMovement" ADD CONSTRAINT "WarehouseMovement_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
