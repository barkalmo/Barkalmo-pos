ALTER TYPE "OnlineOrderPaymentStatus" ADD VALUE 'PARTIALLY_REFUNDED';

CREATE TABLE "OnlineOrderRefund" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "processedById" TEXT NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "providerReference" VARCHAR(120) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "idempotencyKey" VARCHAR(120) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OnlineOrderRefund_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OnlineOrderRefund_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "OnlineOrderRefund_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "OnlineOrderRefund_organizationId_branchId_fkey" FOREIGN KEY ("organizationId", "branchId") REFERENCES "Branch"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OnlineOrderRefund_organizationId_orderId_fkey" FOREIGN KEY ("organizationId", "orderId") REFERENCES "OnlineOrder"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OnlineOrderRefund_processedById_fkey" FOREIGN KEY ("processedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OnlineOrderRefund_organizationId_idempotencyKey_key" ON "OnlineOrderRefund"("organizationId", "idempotencyKey");
CREATE INDEX "OnlineOrderRefund_organizationId_branchId_orderId_createdAt_idx" ON "OnlineOrderRefund"("organizationId", "branchId", "orderId", "createdAt");
CREATE INDEX "OnlineOrderRefund_processedById_createdAt_idx" ON "OnlineOrderRefund"("processedById", "createdAt");
