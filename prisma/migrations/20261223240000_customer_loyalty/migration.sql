CREATE TYPE "LoyaltyTransactionType" AS ENUM ('EARN', 'REDEEM', 'ADJUSTMENT', 'EXPIRY');

CREATE TABLE "Customer" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "customerCode" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "email" TEXT,
  "phone" TEXT,
  "address" TEXT,
  "notes" TEXT,
  "status" "RecordStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LoyaltyProgram" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "earnPointsPerCurrency" DECIMAL(12,4) NOT NULL DEFAULT 1,
  "redemptionValuePerPoint" DECIMAL(12,4) NOT NULL DEFAULT 0.01,
  "minimumRedemptionPoints" INTEGER NOT NULL DEFAULT 100,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LoyaltyProgram_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LoyaltyTransaction" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "saleId" TEXT,
  "type" "LoyaltyTransactionType" NOT NULL,
  "points" INTEGER NOT NULL,
  "note" TEXT,
  "idempotencyKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LoyaltyTransaction_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Sale" ADD COLUMN "customerId" TEXT;

CREATE UNIQUE INDEX "Customer_organizationId_id_key" ON "Customer"("organizationId", "id");
CREATE UNIQUE INDEX "Customer_organizationId_customerCode_key" ON "Customer"("organizationId", "customerCode");
CREATE INDEX "Customer_organizationId_status_displayName_idx" ON "Customer"("organizationId", "status", "displayName");
CREATE INDEX "Customer_organizationId_email_idx" ON "Customer"("organizationId", "email");
CREATE INDEX "Customer_organizationId_phone_idx" ON "Customer"("organizationId", "phone");
CREATE UNIQUE INDEX "LoyaltyProgram_organizationId_key" ON "LoyaltyProgram"("organizationId");
CREATE UNIQUE INDEX "LoyaltyTransaction_organizationId_idempotencyKey_key" ON "LoyaltyTransaction"("organizationId", "idempotencyKey");
CREATE INDEX "LoyaltyTransaction_organizationId_customerId_createdAt_idx" ON "LoyaltyTransaction"("organizationId", "customerId", "createdAt");
CREATE INDEX "LoyaltyTransaction_saleId_idx" ON "LoyaltyTransaction"("saleId");
CREATE INDEX "Sale_customerId_createdAt_idx" ON "Sale"("customerId", "createdAt");

ALTER TABLE "Customer" ADD CONSTRAINT "Customer_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoyaltyProgram" ADD CONSTRAINT "LoyaltyProgram_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION barkalmo_guard_customer_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'LoyaltyTransaction' THEN
    IF NOT EXISTS (SELECT 1 FROM "Customer" c WHERE c.id = NEW."customerId" AND c."organizationId" = NEW."organizationId") THEN
      RAISE EXCEPTION 'Loyalty customer must belong to the transaction organization' USING ERRCODE = '23514';
    END IF;
    IF NEW."saleId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "Sale" s JOIN "Branch" b ON b.id = s."branchId"
      WHERE s.id = NEW."saleId" AND s."customerId" = NEW."customerId" AND b."organizationId" = NEW."organizationId"
    ) THEN
      RAISE EXCEPTION 'Loyalty sale must belong to the same customer and organization' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'Sale' AND NEW."customerId" IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM "Customer" c JOIN "Branch" b ON b.id = NEW."branchId"
      WHERE c.id = NEW."customerId" AND c."organizationId" = b."organizationId"
    ) THEN
      RAISE EXCEPTION 'Sale customer must belong to the branch organization' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Sale_customer_tenant_guard"
BEFORE INSERT OR UPDATE OF "customerId", "branchId" ON "Sale"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_customer_tenant();

CREATE TRIGGER "LoyaltyTransaction_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "customerId", "saleId" ON "LoyaltyTransaction"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_customer_tenant();

CREATE TRIGGER "Customer_organization_immutable"
BEFORE UPDATE OF "organizationId" ON "Customer"
FOR EACH ROW EXECUTE FUNCTION barkalmo_prevent_tenant_reassignment();
