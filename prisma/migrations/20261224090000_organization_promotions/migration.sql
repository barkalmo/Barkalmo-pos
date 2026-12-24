CREATE TYPE "PromotionDiscountType" AS ENUM ('PERCENTAGE', 'FIXED_AMOUNT');

CREATE TABLE "Promotion" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT,
  "discountType" "PromotionDiscountType" NOT NULL,
  "discountValue" DECIMAL(12,4) NOT NULL,
  "minimumSubtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "maximumDiscount" DECIMAL(18,2),
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3),
  "usageLimit" INTEGER,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Promotion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Promotion_discountValue_positive" CHECK ("discountValue" > 0),
  CONSTRAINT "Promotion_minimumSubtotal_nonnegative" CHECK ("minimumSubtotal" >= 0),
  CONSTRAINT "Promotion_maximumDiscount_positive" CHECK ("maximumDiscount" IS NULL OR "maximumDiscount" > 0),
  CONSTRAINT "Promotion_usageLimit_positive" CHECK ("usageLimit" IS NULL OR "usageLimit" > 0),
  CONSTRAINT "Promotion_dates_valid" CHECK ("endsAt" IS NULL OR "endsAt" > "startsAt")
);

ALTER TABLE "Sale"
  ADD COLUMN "promotionDiscount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "Sale_promotionDiscount_nonnegative" CHECK ("promotionDiscount" >= 0);

CREATE TABLE "PromotionRedemption" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "promotionId" TEXT NOT NULL,
  "saleId" TEXT NOT NULL,
  "customerId" TEXT,
  "discountAmount" DECIMAL(18,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PromotionRedemption_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PromotionRedemption_discount_positive" CHECK ("discountAmount" > 0)
);

CREATE UNIQUE INDEX "Promotion_organizationId_id_key" ON "Promotion"("organizationId", "id");
CREATE UNIQUE INDEX "Promotion_organizationId_code_key" ON "Promotion"("organizationId", "code");
CREATE INDEX "Promotion_organizationId_active_startsAt_endsAt_idx" ON "Promotion"("organizationId", "active", "startsAt", "endsAt");
CREATE UNIQUE INDEX "PromotionRedemption_saleId_key" ON "PromotionRedemption"("saleId");
CREATE UNIQUE INDEX "PromotionRedemption_organizationId_promotionId_saleId_key" ON "PromotionRedemption"("organizationId", "promotionId", "saleId");
CREATE INDEX "PromotionRedemption_organizationId_promotionId_createdAt_idx" ON "PromotionRedemption"("organizationId", "promotionId", "createdAt");
CREATE INDEX "PromotionRedemption_customerId_createdAt_idx" ON "PromotionRedemption"("customerId", "createdAt");

ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_promotionId_fkey"
  FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION barkalmo_guard_promotion_redemption_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Promotion" p WHERE p.id = NEW."promotionId" AND p."organizationId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'Promotion redemption must reference a promotion in the same organization' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "Sale" s JOIN "Branch" b ON b.id = s."branchId"
    WHERE s.id = NEW."saleId" AND b."organizationId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'Promotion redemption sale must belong to the same organization' USING ERRCODE = '23514';
  END IF;
  IF NEW."customerId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Customer" c WHERE c.id = NEW."customerId" AND c."organizationId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'Promotion redemption customer must belong to the same organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "PromotionRedemption_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "promotionId", "saleId", "customerId" ON "PromotionRedemption"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_promotion_redemption_tenant();

CREATE TRIGGER "Promotion_organization_immutable"
BEFORE UPDATE OF "organizationId" ON "Promotion"
FOR EACH ROW EXECUTE FUNCTION barkalmo_prevent_tenant_reassignment();

INSERT INTO "Permission" ("id", "code", "description")
VALUES
  ('perm_promotions_read', 'promotions.read', 'View organization promotions and offers.'),
  ('perm_promotions_manage', 'promotions.manage', 'Create, edit and activate organization promotions.')
ON CONFLICT ("code") DO UPDATE SET "description" = EXCLUDED."description";

INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
SELECT 'roleperm_' || md5(r.id || p.id), r.id, p.id
FROM "Role" r
JOIN "Permission" p ON p."code" IN ('promotions.read', 'promotions.manage')
WHERE r."key" = 'owner'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
