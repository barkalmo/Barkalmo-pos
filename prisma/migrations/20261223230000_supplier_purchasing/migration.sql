CREATE TYPE "PurchaseOrderStatus" AS ENUM ('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED');

CREATE TABLE "Supplier" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "contactName" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "taxNumber" TEXT,
  "address" TEXT,
  "notes" TEXT,
  "status" "RecordStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PurchaseOrder" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "supplierId" TEXT NOT NULL,
  "orderNumber" TEXT NOT NULL,
  "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'DRAFT',
  "notes" TEXT,
  "orderedAt" TIMESTAMP(3),
  "expectedAt" TIMESTAMP(3),
  "receivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PurchaseOrderLine" (
  "id" TEXT NOT NULL,
  "purchaseOrderId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "orderedQuantity" DECIMAL(18,3) NOT NULL,
  "receivedQuantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
  "unitCost" DECIMAL(18,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PurchaseOrderLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Supplier_organizationId_id_key" ON "Supplier"("organizationId", "id");
CREATE INDEX "Supplier_organizationId_status_name_idx" ON "Supplier"("organizationId", "status", "name");
CREATE UNIQUE INDEX "PurchaseOrder_branchId_orderNumber_key" ON "PurchaseOrder"("branchId", "orderNumber");
CREATE INDEX "PurchaseOrder_organizationId_status_createdAt_idx" ON "PurchaseOrder"("organizationId", "status", "createdAt");
CREATE INDEX "PurchaseOrder_branchId_createdAt_idx" ON "PurchaseOrder"("branchId", "createdAt");
CREATE INDEX "PurchaseOrder_supplierId_createdAt_idx" ON "PurchaseOrder"("supplierId", "createdAt");
CREATE UNIQUE INDEX "PurchaseOrderLine_purchaseOrderId_productId_key" ON "PurchaseOrderLine"("purchaseOrderId", "productId");
CREATE INDEX "PurchaseOrderLine_productId_idx" ON "PurchaseOrderLine"("productId");

ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prevent cross-tenant supplier, branch, or product references at the database boundary.
CREATE OR REPLACE FUNCTION barkalmo_guard_purchase_order_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE branch_org TEXT; supplier_org TEXT;
BEGIN
  SELECT "organizationId" INTO branch_org FROM "Branch" WHERE id = NEW."branchId";
  SELECT "organizationId" INTO supplier_org FROM "Supplier" WHERE id = NEW."supplierId";
  IF NEW."organizationId" IS DISTINCT FROM branch_org OR NEW."organizationId" IS DISTINCT FROM supplier_org THEN
    RAISE EXCEPTION 'Purchase order organization, branch, and supplier must match' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PurchaseOrder_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "branchId", "supplierId" ON "PurchaseOrder"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_purchase_order_tenant();

CREATE OR REPLACE FUNCTION barkalmo_guard_purchase_order_line_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_org TEXT; product_org TEXT;
BEGIN
  SELECT po."organizationId" INTO order_org FROM "PurchaseOrder" po WHERE po.id = NEW."purchaseOrderId";
  SELECT p."organizationId" INTO product_org FROM "Product" p WHERE p.id = NEW."productId";
  IF order_org IS NULL OR product_org IS NULL OR order_org <> product_org THEN
    RAISE EXCEPTION 'Purchase order line product must belong to the order organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PurchaseOrderLine_tenant_guard"
BEFORE INSERT OR UPDATE OF "purchaseOrderId", "productId" ON "PurchaseOrderLine"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_purchase_order_line_tenant();

CREATE TRIGGER "Supplier_organization_immutable"
BEFORE UPDATE OF "organizationId" ON "Supplier"
FOR EACH ROW EXECUTE FUNCTION barkalmo_prevent_tenant_reassignment();
CREATE TRIGGER "PurchaseOrder_organization_immutable"
BEFORE UPDATE OF "organizationId" ON "PurchaseOrder"
FOR EACH ROW EXECUTE FUNCTION barkalmo_prevent_tenant_reassignment();
