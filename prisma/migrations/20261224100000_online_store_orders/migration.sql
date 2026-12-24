CREATE TYPE "OnlineOrderStatus" AS ENUM ('NEW', 'CONFIRMED', 'READY', 'FULFILLED', 'CANCELLED');
CREATE TYPE "OnlineFulfillmentType" AS ENUM ('PICKUP', 'DELIVERY');

CREATE TABLE "OnlineOrder" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "customerName" TEXT NOT NULL,
  "customerPhone" TEXT NOT NULL,
  "customerEmail" TEXT,
  "fulfillmentType" "OnlineFulfillmentType" NOT NULL,
  "deliveryAddress" TEXT,
  "customerNote" TEXT,
  "status" "OnlineOrderStatus" NOT NULL DEFAULT 'NEW',
  "subtotal" DECIMAL(18,2) NOT NULL,
  "total" DECIMAL(18,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OnlineOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OnlineOrder_amounts_nonnegative" CHECK ("subtotal" >= 0 AND "total" >= 0),
  CONSTRAINT "OnlineOrder_delivery_address_required" CHECK ("fulfillmentType" <> 'DELIVERY' OR COALESCE(length(trim("deliveryAddress")), 0) > 0)
);

CREATE TABLE "OnlineOrderLine" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productName" TEXT NOT NULL,
  "sku" TEXT NOT NULL,
  "quantity" DECIMAL(18,3) NOT NULL,
  "unitPrice" DECIMAL(18,2) NOT NULL,
  "lineTotal" DECIMAL(18,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OnlineOrderLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OnlineOrderLine_values_positive" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "lineTotal" >= 0)
);

CREATE UNIQUE INDEX "OnlineOrder_organizationId_id_key" ON "OnlineOrder"("organizationId", "id");
CREATE INDEX "OnlineOrder_organizationId_branchId_status_createdAt_idx" ON "OnlineOrder"("organizationId", "branchId", "status", "createdAt");
CREATE INDEX "OnlineOrder_customerPhone_createdAt_idx" ON "OnlineOrder"("customerPhone", "createdAt");
CREATE INDEX "OnlineOrderLine_orderId_idx" ON "OnlineOrderLine"("orderId");
CREATE INDEX "OnlineOrderLine_organizationId_productId_idx" ON "OnlineOrderLine"("organizationId", "productId");

ALTER TABLE "OnlineOrder" ADD CONSTRAINT "OnlineOrder_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnlineOrder" ADD CONSTRAINT "OnlineOrder_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OnlineOrderLine" ADD CONSTRAINT "OnlineOrderLine_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "OnlineOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnlineOrderLine" ADD CONSTRAINT "OnlineOrderLine_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION barkalmo_guard_online_order_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Branch" b WHERE b.id = NEW."branchId" AND b."organizationId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'Online order branch must belong to the same organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "OnlineOrder_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "branchId" ON "OnlineOrder"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_online_order_tenant();

CREATE OR REPLACE FUNCTION barkalmo_guard_online_order_line_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "OnlineOrder" o WHERE o.id = NEW."orderId" AND o."organizationId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'Online order line must belong to its order organization' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "Product" p WHERE p.id = NEW."productId" AND p."organizationId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'Online order line product must belong to the same organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "OnlineOrderLine_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "orderId", "productId" ON "OnlineOrderLine"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_online_order_line_tenant();

CREATE TRIGGER "OnlineOrder_organization_immutable"
BEFORE UPDATE OF "organizationId" ON "OnlineOrder"
FOR EACH ROW EXECUTE FUNCTION barkalmo_prevent_tenant_reassignment();

INSERT INTO "Permission" ("id", "code", "description")
VALUES
  ('perm_online_orders_read', 'online_orders.read', 'View customer online orders for an organization branch.'),
  ('perm_online_orders_manage', 'online_orders.manage', 'Update customer online order fulfilment status.')
ON CONFLICT ("code") DO UPDATE SET "description" = EXCLUDED."description";

INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
SELECT 'roleperm_' || md5(r.id || p.id), r.id, p.id
FROM "Role" r
JOIN "Permission" p ON p."code" IN ('online_orders.read', 'online_orders.manage')
WHERE r."key" = 'owner'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
