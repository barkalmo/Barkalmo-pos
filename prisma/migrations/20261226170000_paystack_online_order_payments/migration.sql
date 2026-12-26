CREATE TYPE "PaystackPaymentStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED', 'DUPLICATE');

CREATE TABLE "PaystackPayment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "onlineOrderId" TEXT,
  "saleId" TEXT,
  "initiatedById" TEXT NOT NULL,
  "reference" VARCHAR(120) NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "currencyCode" VARCHAR(3) NOT NULL,
  "status" "PaystackPaymentStatus" NOT NULL DEFAULT 'PENDING',
  "resultDescription" VARCHAR(500),
  "callbackReceivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaystackPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaystackPayment_reference_key" ON "PaystackPayment"("reference");
CREATE INDEX "PaystackPayment_organizationId_branchId_status_createdAt_idx"
  ON "PaystackPayment"("organizationId", "branchId", "status", "createdAt");
CREATE INDEX "PaystackPayment_onlineOrderId_createdAt_idx"
  ON "PaystackPayment"("onlineOrderId", "createdAt");
CREATE INDEX "PaystackPayment_saleId_createdAt_idx"
  ON "PaystackPayment"("saleId", "createdAt");

ALTER TABLE "PaystackPayment" ADD CONSTRAINT "PaystackPayment_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaystackPayment" ADD CONSTRAINT "PaystackPayment_organizationId_branchId_fkey"
  FOREIGN KEY ("organizationId", "branchId") REFERENCES "Branch"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaystackPayment" ADD CONSTRAINT "PaystackPayment_organizationId_onlineOrderId_fkey"
  FOREIGN KEY ("organizationId", "onlineOrderId") REFERENCES "OnlineOrder"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaystackPayment" ADD CONSTRAINT "PaystackPayment_initiatedById_fkey"
  FOREIGN KEY ("initiatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaystackPayment" ADD CONSTRAINT "PaystackPayment_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaystackPayment" ADD CONSTRAINT "PaystackPayment_exactly_one_order_or_sale_check"
  CHECK (("onlineOrderId" IS NOT NULL)::int + ("saleId" IS NOT NULL)::int = 1);
