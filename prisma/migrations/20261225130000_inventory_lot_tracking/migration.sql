-- Branch-scoped lot records with database-enforced tenant ownership.
CREATE TABLE "InventoryLot" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "purchaseOrderId" TEXT,
  "purchaseOrderLineId" TEXT,
  "supplierId" TEXT,
  "lotCode" TEXT NOT NULL,
  "manufactureDate" TIMESTAMP(3),
  "expiryDate" TIMESTAMP(3),
  "receivedQuantity" DECIMAL(18,3) NOT NULL,
  "remainingQuantity" DECIMAL(18,3) NOT NULL,
  "unitCost" DECIMAL(18,2),
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InventoryLot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryLot_received_positive" CHECK ("receivedQuantity" > 0),
  CONSTRAINT "InventoryLot_remaining_valid" CHECK ("remainingQuantity" >= 0 AND "remainingQuantity" <= "receivedQuantity"),
  CONSTRAINT "InventoryLot_dates_valid" CHECK ("manufactureDate" IS NULL OR "expiryDate" IS NULL OR "manufactureDate" <= "expiryDate"),
  CONSTRAINT "InventoryLot_code_nonempty" CHECK (length(btrim("lotCode")) > 0)
);

CREATE UNIQUE INDEX "InventoryLot_tenant_branch_product_code_key"
  ON "InventoryLot"("organizationId", "branchId", "productId", "lotCode");
CREATE INDEX "InventoryLot_expiry_lookup_idx"
  ON "InventoryLot"("organizationId", "branchId", "expiryDate", "remainingQuantity");
CREATE INDEX "InventoryLot_purchase_idx"
  ON "InventoryLot"("purchaseOrderId", "purchaseOrderLineId");

ALTER TABLE "InventoryLot"
  ADD CONSTRAINT "InventoryLot_organization_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryLot_branch_tenant_fkey"
  FOREIGN KEY ("organizationId", "branchId") REFERENCES "Branch"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryLot_product_tenant_fkey"
  FOREIGN KEY ("organizationId", "productId") REFERENCES "Product"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryLot_purchaseOrder_fkey"
  FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryLot_purchaseOrderLine_fkey"
  FOREIGN KEY ("purchaseOrderLineId") REFERENCES "PurchaseOrderLine"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryLot_supplier_fkey"
  FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "InventoryLotAllocation" (
  "id" TEXT NOT NULL,
  "lotId" TEXT NOT NULL,
  "saleLineId" TEXT,
  "inventoryMovementId" TEXT,
  "quantity" DECIMAL(18,3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InventoryLotAllocation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryLotAllocation_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "InventoryLotAllocation_target_required" CHECK ("saleLineId" IS NOT NULL OR "inventoryMovementId" IS NOT NULL)
);
CREATE INDEX "InventoryLotAllocation_lot_created_idx" ON "InventoryLotAllocation"("lotId", "createdAt");
CREATE INDEX "InventoryLotAllocation_saleLine_idx" ON "InventoryLotAllocation"("saleLineId");
CREATE INDEX "InventoryLotAllocation_movement_idx" ON "InventoryLotAllocation"("inventoryMovementId");
ALTER TABLE "InventoryLotAllocation"
  ADD CONSTRAINT "InventoryLotAllocation_lot_fkey"
  FOREIGN KEY ("lotId") REFERENCES "InventoryLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryLotAllocation_saleLine_fkey"
  FOREIGN KEY ("saleLineId") REFERENCES "SaleLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryLotAllocation_movement_fkey"
  FOREIGN KEY ("inventoryMovementId") REFERENCES "InventoryMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve traceability for stock already on hand when lot tracking is introduced.
INSERT INTO "InventoryLot" (
  "id", "organizationId", "branchId", "productId", "lotCode",
  "receivedQuantity", "remainingQuantity", "receivedAt", "createdAt", "updatedAt"
)
SELECT
  'legacy-lot-' || ib."id", b."organizationId", ib."branchId", ib."productId",
  'LEGACY-' || ib."id", ib."quantity", ib."quantity", ib."updatedAt", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "InventoryBalance" ib
JOIN "Branch" b ON b."id" = ib."branchId"
JOIN "Product" p ON p."id" = ib."productId" AND p."organizationId" = b."organizationId"
WHERE ib."quantity" > 0;

-- Prevent a lot from claiming a purchase order, order line, or supplier from another tenant.
CREATE OR REPLACE FUNCTION barkalmo_guard_inventory_lot_origin()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_row RECORD; line_row RECORD; supplier_org TEXT;
BEGIN
  IF NEW."purchaseOrderId" IS NOT NULL THEN
    SELECT "organizationId", "branchId", "supplierId" INTO order_row FROM "PurchaseOrder" WHERE "id" = NEW."purchaseOrderId";
    IF NOT FOUND OR order_row."organizationId" <> NEW."organizationId" OR order_row."branchId" <> NEW."branchId" THEN
      RAISE EXCEPTION 'Lot purchase order must match its organization and branch' USING ERRCODE = '23514';
    END IF;
    IF NEW."supplierId" IS NOT NULL AND order_row."supplierId" <> NEW."supplierId" THEN
      RAISE EXCEPTION 'Lot supplier must match its purchase order supplier' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."purchaseOrderLineId" IS NOT NULL THEN
    SELECT "purchaseOrderId", "productId" INTO line_row FROM "PurchaseOrderLine" WHERE "id" = NEW."purchaseOrderLineId";
    IF NOT FOUND OR line_row."purchaseOrderId" IS DISTINCT FROM NEW."purchaseOrderId" OR line_row."productId" <> NEW."productId" THEN
      RAISE EXCEPTION 'Lot purchase order line must match its purchase order and product' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."supplierId" IS NOT NULL THEN
    SELECT "organizationId" INTO supplier_org FROM "Supplier" WHERE "id" = NEW."supplierId";
    IF NOT FOUND OR supplier_org <> NEW."organizationId" THEN
      RAISE EXCEPTION 'Lot supplier must belong to its organization' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "InventoryLot_origin_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "branchId", "productId", "purchaseOrderId", "purchaseOrderLineId", "supplierId"
ON "InventoryLot" FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_inventory_lot_origin();
-- Ensure an allocation cannot link a sale or stock movement to another product/branch's lot.
CREATE OR REPLACE FUNCTION barkalmo_guard_inventory_lot_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE lot_row RECORD; sale_row RECORD; movement_row RECORD;
BEGIN
  SELECT "organizationId", "branchId", "productId" INTO lot_row
  FROM "InventoryLot" WHERE "id" = NEW."lotId";
  IF lot_row IS NULL THEN
    RAISE EXCEPTION 'Inventory lot does not exist' USING ERRCODE = '23503';
  END IF;
  IF NEW."saleLineId" IS NOT NULL THEN
    SELECT s."branchId", sl."productId" INTO sale_row
    FROM "SaleLine" sl JOIN "Sale" s ON s."id" = sl."saleId"
    WHERE sl."id" = NEW."saleLineId";
    IF sale_row IS NULL OR sale_row."branchId" <> lot_row."branchId" OR sale_row."productId" <> lot_row."productId" THEN
      RAISE EXCEPTION 'Lot allocation sale line must match lot branch and product' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."inventoryMovementId" IS NOT NULL THEN
    SELECT "branchId", "productId" INTO movement_row
    FROM "InventoryMovement" WHERE "id" = NEW."inventoryMovementId";
    IF movement_row IS NULL OR movement_row."branchId" <> lot_row."branchId" OR movement_row."productId" <> lot_row."productId" THEN
      RAISE EXCEPTION 'Lot allocation movement must match lot branch and product' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "InventoryLotAllocation_tenant_guard"
BEFORE INSERT OR UPDATE OF "lotId", "saleLineId", "inventoryMovementId"
ON "InventoryLotAllocation"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_inventory_lot_allocation();
