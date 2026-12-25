CREATE TYPE "InventoryCountStatus" AS ENUM ('COUNTING', 'SUBMITTED', 'APPROVED', 'VOIDED');

CREATE TABLE "InventoryCountSession" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "status" "InventoryCountStatus" NOT NULL DEFAULT 'COUNTING',
  "note" TEXT,
  "createdById" TEXT NOT NULL,
  "approvedById" TEXT,
  "submittedAt" TIMESTAMP(3),
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InventoryCountSession_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InventoryCountSession_org_id_key" ON "InventoryCountSession"("organizationId", "id");
CREATE UNIQUE INDEX "InventoryCountSession_branch_reference_key" ON "InventoryCountSession"("branchId", "reference");
CREATE INDEX "InventoryCountSession_org_branch_status_created_idx" ON "InventoryCountSession"("organizationId", "branchId", "status", "createdAt");
ALTER TABLE "InventoryCountSession"
  ADD CONSTRAINT "InventoryCountSession_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryCountSession_branch_tenant_fkey" FOREIGN KEY ("organizationId", "branchId") REFERENCES "Branch"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryCountSession_creator_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryCountSession_approver_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "InventoryCountLine" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "expectedQuantity" DECIMAL(18,3) NOT NULL,
  "countedQuantity" DECIMAL(18,3),
  "variance" DECIMAL(18,3),
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InventoryCountLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryCountLine_expected_nonnegative" CHECK ("expectedQuantity" >= 0),
  CONSTRAINT "InventoryCountLine_counted_nonnegative" CHECK ("countedQuantity" IS NULL OR "countedQuantity" >= 0),
  CONSTRAINT "InventoryCountLine_variance_consistent" CHECK ("variance" IS NULL OR ("countedQuantity" IS NOT NULL AND "variance" = "countedQuantity" - "expectedQuantity"))
);
CREATE UNIQUE INDEX "InventoryCountLine_session_product_key" ON "InventoryCountLine"("sessionId", "productId");
CREATE INDEX "InventoryCountLine_org_product_idx" ON "InventoryCountLine"("organizationId", "productId");
ALTER TABLE "InventoryCountLine"
  ADD CONSTRAINT "InventoryCountLine_session_tenant_fkey" FOREIGN KEY ("organizationId", "sessionId") REFERENCES "InventoryCountSession"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryCountLine_product_tenant_fkey" FOREIGN KEY ("organizationId", "productId") REFERENCES "Product"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
