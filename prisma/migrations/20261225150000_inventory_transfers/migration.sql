ALTER TABLE "InventoryLot" ADD COLUMN "sourceLotCode" TEXT;

CREATE TABLE "InventoryTransfer" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "sourceBranchId" TEXT NOT NULL,
  "destinationBranchId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "quantity" DECIMAL(18,3) NOT NULL,
  "note" TEXT,
  "actorUserId" TEXT NOT NULL,
  "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InventoryTransfer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryTransfer_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "InventoryTransfer_distinct_branches" CHECK ("sourceBranchId" <> "destinationBranchId")
);
CREATE UNIQUE INDEX "InventoryTransfer_org_reference_key" ON "InventoryTransfer"("organizationId", "reference");
CREATE INDEX "InventoryTransfer_org_source_completed_idx" ON "InventoryTransfer"("organizationId", "sourceBranchId", "completedAt");
CREATE INDEX "InventoryTransfer_org_destination_completed_idx" ON "InventoryTransfer"("organizationId", "destinationBranchId", "completedAt");
CREATE INDEX "InventoryTransfer_org_product_completed_idx" ON "InventoryTransfer"("organizationId", "productId", "completedAt");
ALTER TABLE "InventoryTransfer"
  ADD CONSTRAINT "InventoryTransfer_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryTransfer_source_branch_tenant_fkey" FOREIGN KEY ("organizationId", "sourceBranchId") REFERENCES "Branch"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryTransfer_destination_branch_tenant_fkey" FOREIGN KEY ("organizationId", "destinationBranchId") REFERENCES "Branch"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryTransfer_product_tenant_fkey" FOREIGN KEY ("organizationId", "productId") REFERENCES "Product"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryTransfer_actor_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
