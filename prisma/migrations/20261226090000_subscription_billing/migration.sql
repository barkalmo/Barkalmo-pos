CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING','ACTIVE','PAST_DUE','SUSPENDED','CANCELLED');
CREATE TYPE "SubscriptionBillingCycle" AS ENUM ('MONTHLY','ANNUAL');
CREATE TYPE "SubscriptionInvoiceStatus" AS ENUM ('OPEN','PARTIALLY_PAID','PAID','OVERDUE','VOID');

CREATE TABLE "SubscriptionPlan" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "description" TEXT,
  "monthlyPrice" DECIMAL(18,2) NOT NULL,
  "annualPrice" DECIMAL(18,2) NOT NULL,
  "currencyCode" VARCHAR(3) NOT NULL DEFAULT 'KES',
  "maxBranches" INTEGER,
  "maxUsers" INTEGER,
  "invoiceDueDays" INTEGER NOT NULL DEFAULT 7,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubscriptionPlan_monthlyPrice_check" CHECK ("monthlyPrice" >= 0),
  CONSTRAINT "SubscriptionPlan_annualPrice_check" CHECK ("annualPrice" >= 0),
  CONSTRAINT "SubscriptionPlan_limits_check" CHECK (("maxBranches" IS NULL OR "maxBranches" > 0) AND ("maxUsers" IS NULL OR "maxUsers" > 0) AND "invoiceDueDays" BETWEEN 0 AND 90)
);
CREATE UNIQUE INDEX "SubscriptionPlan_code_key" ON "SubscriptionPlan"("code");

CREATE TABLE "Subscription" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "status" "SubscriptionStatus" NOT NULL DEFAULT 'TRIALING',
  "billingCycle" "SubscriptionBillingCycle" NOT NULL DEFAULT 'MONTHLY',
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "currentPeriodStart" TIMESTAMP(3) NOT NULL,
  "currentPeriodEnd" TIMESTAMP(3) NOT NULL,
  "trialEndsAt" TIMESTAMP(3),
  "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Subscription_period_check" CHECK ("currentPeriodEnd" > "currentPeriodStart")
);
CREATE UNIQUE INDEX "Subscription_organizationId_key" ON "Subscription"("organizationId");
CREATE UNIQUE INDEX "Subscription_organizationId_id_key" ON "Subscription"("organizationId","id");
CREATE INDEX "Subscription_status_currentPeriodEnd_idx" ON "Subscription"("status","currentPeriodEnd");
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SubscriptionInvoice" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "subscriptionId" TEXT NOT NULL,
  "invoiceNumber" VARCHAR(40) NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "currencyCode" VARCHAR(3) NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "status" "SubscriptionInvoiceStatus" NOT NULL DEFAULT 'OPEN',
  "paidAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SubscriptionInvoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubscriptionInvoice_amount_check" CHECK ("amount" >= 0),
  CONSTRAINT "SubscriptionInvoice_period_check" CHECK ("periodEnd" > "periodStart")
);
CREATE UNIQUE INDEX "SubscriptionInvoice_organizationId_id_key" ON "SubscriptionInvoice"("organizationId","id");
CREATE UNIQUE INDEX "SubscriptionInvoice_organizationId_invoiceNumber_key" ON "SubscriptionInvoice"("organizationId","invoiceNumber");
CREATE UNIQUE INDEX "SubscriptionInvoice_organizationId_subscriptionId_periodStart_periodEnd_key" ON "SubscriptionInvoice"("organizationId","subscriptionId","periodStart","periodEnd");
CREATE INDEX "SubscriptionInvoice_organizationId_status_dueAt_idx" ON "SubscriptionInvoice"("organizationId","status","dueAt");
ALTER TABLE "SubscriptionInvoice" ADD CONSTRAINT "SubscriptionInvoice_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubscriptionInvoice" ADD CONSTRAINT "SubscriptionInvoice_organizationId_subscriptionId_fkey"
  FOREIGN KEY ("organizationId","subscriptionId") REFERENCES "Subscription"("organizationId","id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SubscriptionPayment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "recordedById" TEXT NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "reference" VARCHAR(120) NOT NULL,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubscriptionPayment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubscriptionPayment_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "SubscriptionPayment_organizationId_reference_key" ON "SubscriptionPayment"("organizationId","reference");
CREATE INDEX "SubscriptionPayment_organizationId_invoiceId_createdAt_idx" ON "SubscriptionPayment"("organizationId","invoiceId","createdAt");
ALTER TABLE "SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_organizationId_invoiceId_fkey"
  FOREIGN KEY ("organizationId","invoiceId") REFERENCES "SubscriptionInvoice"("organizationId","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_recordedById_fkey"
  FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
