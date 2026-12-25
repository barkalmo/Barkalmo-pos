-- Composite tenant keys are required targets for the tenant-scoped foreign keys below.
-- The entity IDs are globally unique, but PostgreSQL still requires an exact
-- unique key matching the referenced column list.
CREATE UNIQUE INDEX "Branch_organizationId_id_key" ON "Branch"("organizationId", "id");
CREATE UNIQUE INDEX "Product_organizationId_id_key" ON "Product"("organizationId", "id");

CREATE TABLE "InventoryReorderRule" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "minimumQuantity" DECIMAL(18,3) NOT NULL,
  "targetQuantity" DECIMAL(18,3) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InventoryReorderRule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryReorderRule_minimum_nonnegative" CHECK ("minimumQuantity" >= 0),
  CONSTRAINT "InventoryReorderRule_target_gt_minimum" CHECK ("targetQuantity" > "minimumQuantity")
);
CREATE UNIQUE INDEX "InventoryReorderRule_branchId_productId_key" ON "InventoryReorderRule"("branchId", "productId");
CREATE INDEX "InventoryReorderRule_organizationId_branchId_active_idx" ON "InventoryReorderRule"("organizationId", "branchId", "active");
ALTER TABLE "InventoryReorderRule" ADD CONSTRAINT "InventoryReorderRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InventoryReorderRule" ADD CONSTRAINT "InventoryReorderRule_organizationId_branchId_fkey" FOREIGN KEY ("organizationId", "branchId") REFERENCES "Branch"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InventoryReorderRule" ADD CONSTRAINT "InventoryReorderRule_organizationId_productId_fkey" FOREIGN KEY ("organizationId", "productId") REFERENCES "Product"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
