CREATE TYPE "MpesaPaymentStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED', 'DUPLICATE');

CREATE TABLE "MpesaConfiguration" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "businessShortCode" VARCHAR(12) NOT NULL,
  "transactionType" VARCHAR(40) NOT NULL DEFAULT 'CustomerPayBillOnline',
  "environment" VARCHAR(12) NOT NULL DEFAULT 'SANDBOX',
  "consumerKeyCiphertext" TEXT NOT NULL,
  "consumerSecretCiphertext" TEXT NOT NULL,
  "passkeyCiphertext" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MpesaConfiguration_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MpesaConfiguration_environment_check" CHECK ("environment" IN ('SANDBOX','PRODUCTION')),
  CONSTRAINT "MpesaConfiguration_transaction_type_check" CHECK ("transactionType" IN ('CustomerPayBillOnline','CustomerBuyGoodsOnline'))
);
CREATE UNIQUE INDEX "MpesaConfiguration_organizationId_key" ON "MpesaConfiguration"("organizationId");
CREATE INDEX "MpesaConfiguration_enabled_idx" ON "MpesaConfiguration"("enabled");
ALTER TABLE "MpesaConfiguration" ADD CONSTRAINT "MpesaConfiguration_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "MpesaPayment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "onlineOrderId" TEXT NOT NULL,
  "initiatedById" TEXT NOT NULL,
  "idempotencyKey" VARCHAR(120) NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "phoneNumber" VARCHAR(15) NOT NULL,
  "status" "MpesaPaymentStatus" NOT NULL DEFAULT 'PENDING',
  "merchantRequestId" VARCHAR(120),
  "checkoutRequestId" VARCHAR(120),
  "mpesaReceiptNumber" VARCHAR(32),
  "resultCode" INTEGER,
  "resultDescription" VARCHAR(500),
  "callbackReceivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MpesaPayment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MpesaPayment_amount_positive" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "MpesaPayment_checkoutRequestId_key" ON "MpesaPayment"("checkoutRequestId");
CREATE UNIQUE INDEX "MpesaPayment_mpesaReceiptNumber_key" ON "MpesaPayment"("mpesaReceiptNumber");
CREATE UNIQUE INDEX "MpesaPayment_organizationId_idempotencyKey_key" ON "MpesaPayment"("organizationId","idempotencyKey");
CREATE INDEX "MpesaPayment_organizationId_branchId_status_createdAt_idx" ON "MpesaPayment"("organizationId","branchId","status","createdAt");
CREATE INDEX "MpesaPayment_onlineOrderId_createdAt_idx" ON "MpesaPayment"("onlineOrderId","createdAt");
ALTER TABLE "MpesaPayment" ADD CONSTRAINT "MpesaPayment_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MpesaPayment" ADD CONSTRAINT "MpesaPayment_organizationId_branchId_fkey"
  FOREIGN KEY ("organizationId","branchId") REFERENCES "Branch"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MpesaPayment" ADD CONSTRAINT "MpesaPayment_organizationId_onlineOrderId_fkey"
  FOREIGN KEY ("organizationId","onlineOrderId") REFERENCES "OnlineOrder"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MpesaPayment" ADD CONSTRAINT "MpesaPayment_initiatedById_fkey"
  FOREIGN KEY ("initiatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
