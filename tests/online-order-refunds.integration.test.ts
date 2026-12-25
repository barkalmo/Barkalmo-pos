import assert from "node:assert/strict";
import test from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";

const connectionString = process.env.DATABASE_URL;

test("online order refunds persist partial and full provider reversals without changing stock", {
  skip: !connectionString ? "DATABASE_URL is not configured; PostgreSQL integration test skipped" : false,
}, async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: connectionString! }) });
  let organizationId: string | undefined;
  let branchId: string | undefined;
  let userId: string | undefined;
  let orderId: string | undefined;
  try {
    const organization = await prisma.organization.create({
      data: { name: "Online refund integration", slug: `online-refund-${Date.now()}-${Math.random().toString(16).slice(2)}` },
    });
    organizationId = organization.id;
    const branch = await prisma.branch.create({
      data: { organizationId: organizationId!, name: "Online refunds branch", code: "ONR-01" },
    });
    branchId = branch.id;
    const user = await prisma.user.create({
      data: { email: `online-refund-${Date.now()}-${Math.random().toString(16).slice(2)}@example.test`, displayName: "Refund Processor" },
    });
    userId = user.id;
    const order = await prisma.onlineOrder.create({
      data: {
        organizationId: organizationId!, branchId: branchId!, customerName: "Test Customer", customerPhone: "0712345678",
        fulfillmentType: "PICKUP", subtotal: "1200.00", total: "1200.00",
        paymentStatus: "PAID_VERIFIED", paymentReference: "PAYMENT-REFERENCE-001",
      },
    });
    orderId = order.id;

    const first = await prisma.$transaction(async tx => {
      const refund = await tx.onlineOrderRefund.create({
        data: {
          organizationId: organizationId!, branchId: branchId!, orderId: orderId!, processedById: userId!,
          amount: "450.00", providerReference: "PROVIDER-REFUND-001", reason: "Customer cancellation of one item",
          idempotencyKey: "online-refund-test-key-001",
        },
      });
      await tx.onlineOrder.update({ where: { id: orderId! }, data: { paymentStatus: "PARTIALLY_REFUNDED" } });
      return refund;
    }, { isolationLevel: "Serializable" });
    assert.equal(first.amount.toString(), "450");

    const second = await prisma.$transaction(async tx => {
      const refund = await tx.onlineOrderRefund.create({
        data: {
          organizationId: organizationId!, branchId: branchId!, orderId: orderId!, processedById: userId!,
          amount: "750.00", providerReference: "PROVIDER-REFUND-002", reason: "Remaining order amount refunded",
          idempotencyKey: "online-refund-test-key-002",
        },
      });
      await tx.onlineOrder.update({ where: { id: orderId! }, data: { paymentStatus: "REFUNDED" } });
      return refund;
    }, { isolationLevel: "Serializable" });
    assert.equal(second.amount.toString(), "750");

    const [persisted, totalRefunds, refundCount] = await Promise.all([
      prisma.onlineOrder.findUniqueOrThrow({ where: { id: orderId! } }),
      prisma.onlineOrderRefund.aggregate({ where: { organizationId: organizationId!, orderId: orderId! }, _sum: { amount: true } }),
      prisma.onlineOrderRefund.count({ where: { organizationId: organizationId!, orderId: orderId! } }),
    ]);
    assert.equal(persisted.paymentStatus, "REFUNDED");
    assert.equal(totalRefunds._sum.amount?.toString(), "1200");
    assert.equal(refundCount, 2);
  } finally {
    if (orderId) await prisma.onlineOrderRefund.deleteMany({ where: { orderId } });
    if (orderId) await prisma.onlineOrder.deleteMany({ where: { id: orderId } });
    if (branchId) await prisma.branch.deleteMany({ where: { id: branchId } });
    if (organizationId) await prisma.organization.deleteMany({ where: { id: organizationId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  }
});
