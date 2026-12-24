CREATE TYPE "OnlineStockReservationStatus" AS ENUM ('ACTIVE', 'RELEASED', 'CONSUMED');
CREATE TYPE "OnlineOrderPaymentStatus" AS ENUM ('PENDING', 'PAID_VERIFIED', 'FAILED', 'REFUNDED');

ALTER TABLE "OnlineOrder"
  ADD COLUMN "paymentStatus" "OnlineOrderPaymentStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "paymentReference" TEXT,
  ADD COLUMN "paymentVerifiedAt" TIMESTAMP(3);

CREATE TABLE "OnlineStockReservation" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "quantity" DECIMAL(18,3) NOT NULL,
  "status" "OnlineStockReservationStatus" NOT NULL DEFAULT 'ACTIVE',
  "expiresAt" TIMESTAMP(3),
  "releasedAt" TIMESTAMP(3),
  "consumedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OnlineStockReservation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OnlineStockReservation_quantity_positive" CHECK ("quantity" > 0)
);
CREATE UNIQUE INDEX "OnlineStockReservation_orderId_productId_key" ON "OnlineStockReservation"("orderId","productId");
CREATE INDEX "OnlineStockReservation_org_branch_product_status_idx" ON "OnlineStockReservation"("organizationId","branchId","productId","status");
CREATE INDEX "OnlineStockReservation_expiresAt_status_idx" ON "OnlineStockReservation"("expiresAt","status");
ALTER TABLE "OnlineStockReservation" ADD CONSTRAINT "OnlineStockReservation_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OnlineOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnlineStockReservation" ADD CONSTRAINT "OnlineStockReservation_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OnlineStockReservation" ADD CONSTRAINT "OnlineStockReservation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION barkalmo_guard_online_stock_reservation_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "OnlineOrder" o WHERE o.id = NEW."orderId" AND o."organizationId" = NEW."organizationId" AND o."branchId" = NEW."branchId") THEN
    RAISE EXCEPTION 'Reservation must match its order tenant and branch' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Product" p WHERE p.id = NEW."productId" AND p."organizationId" = NEW."organizationId") THEN
    RAISE EXCEPTION 'Reservation product must belong to the same organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "OnlineStockReservation_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId","orderId","branchId","productId" ON "OnlineStockReservation"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_online_stock_reservation_tenant();
