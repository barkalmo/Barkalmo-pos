import assert from "node:assert/strict";
import test from "node:test";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";
import { calculateCashVariance, calculateExpectedCash } from "../lib/domain/cashout-calculation.ts";

const connectionString = process.env.DATABASE_URL;

test("PostgreSQL cashier shift, payments and cash movements persist with correct reconciliation", {
  skip: !connectionString ? "DATABASE_URL is not configured; PostgreSQL integration test skipped" : false,
}, async () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString! }),
  });

  let organizationId: string | undefined;
  let branchId: string | undefined;
  let cashierId: string | undefined;
  let shiftId: string | undefined;
  let productId: string | undefined;

  try {
    const organization = await prisma.organization.create({
      data: { name: "Cashout integration test", slug: `cashout-test-${Date.now()}-${Math.random().toString(16).slice(2)}` },
    });
    organizationId = organization.id;

    const branch = await prisma.branch.create({
      data: { organizationId: organizationId!, name: "Integration branch", code: "TEST-01" },
    });
    branchId = branch.id;

    const cashier = await prisma.user.create({
      data: { email: `cashier-${Date.now()}-${Math.random().toString(16).slice(2)}@example.test`, displayName: "Test Cashier" },
    });
    cashierId = cashier.id;

    const shift = await prisma.cashierShift.create({
      data: { organizationId: organizationId!, branchId: branchId!, cashierUserId: cashierId!, openedById: cashierId!, openingFloat: "1000.00" },
    });
    shiftId = shift.id;

    const product = await prisma.product.create({
      data: {
        organizationId: organizationId!,
        name: "Integration stock item",
        sku: `STOCK-${Date.now()}`,
        unitPrice: "15.00",
        quantityScale: 0,
        trackInventory: true,
      },
    });
    productId = product.id;
    await prisma.inventoryBalance.create({
      data: { branchId: branchId!, productId: productId!, quantity: "10.000" },
    });

    await assert.rejects(
      prisma.cashierShift.create({
        data: { organizationId: organizationId!, branchId: branchId!, cashierUserId: cashierId!, openedById: cashierId!, openingFloat: "50.00" },
      }),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "P2002",
      "a cashier must not have two open shifts in one branch",
    );

    const sale = await prisma.sale.create({
      data: {
        branchId: branchId!,
        cashierShiftId: shiftId!,
        receiptNo: `CASHOUT-${Date.now()}`,
        status: "COMPLETED",
        subtotal: "1500.00",
        grandTotal: "1500.00",
        payments: {
          create: [
            { method: "CASH", amount: "1200.00" },
            { method: "CARD", amount: "300.00" },
          ],
        },
      },
    });

    const checkoutReceipt = `CHECKOUT-${Date.now()}`;
    const checkoutSale = await prisma.$transaction(async (tx) => {
      const created = await tx.sale.create({
        data: {
          branchId: branchId!, cashierShiftId: shiftId!, receiptNo: checkoutReceipt,
          status: "COMPLETED", subtotal: "30.00", grandTotal: "30.00",
          lines: { create: [{ productId: productId!, quantity: "2.000", unitPrice: "15.00", lineTotal: "30.00" }] },
          payments: { create: { method: "CASH", amount: "30.00" } },
        },
      });
      const stock = await tx.inventoryBalance.updateMany({
        where: { branchId: branchId!, productId: productId!, quantity: { gte: "2.000" } },
        data: { quantity: { decrement: "2.000" } },
      });
      assert.equal(stock.count, 1);
      await tx.inventoryMovement.create({
        data: {
          organizationId: organizationId!, branchId: branchId!, productId: productId!,
          actorUserId: cashierId!, type: "SALE", quantity: "-2.000",
          referenceType: "SALE", referenceId: created.id,
          idempotencyKey: `SALE:${created.id}:${productId}`, note: `Receipt ${checkoutReceipt}`,
        },
      });
      return created;
    }, { isolationLevel: "Serializable" });

    const remainingStock = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { branchId_productId: { branchId: branchId!, productId: productId! } },
    });
    assert.equal(remainingStock.quantity.toString(), "8");

    const rejectedReceipt = `REJECTED-${Date.now()}`;
    await assert.rejects(
      prisma.$transaction(async (tx) => {
        const attempted = await tx.sale.create({
          data: {
            branchId: branchId!, cashierShiftId: shiftId!, receiptNo: rejectedReceipt,
            status: "COMPLETED", subtotal: "300.00", grandTotal: "300.00",
            lines: { create: [{ productId: productId!, quantity: "20.000", unitPrice: "15.00", lineTotal: "300.00" }] },
            payments: { create: { method: "CASH", amount: "300.00" } },
          },
        });
        const stock = await tx.inventoryBalance.updateMany({
          where: { branchId: branchId!, productId: productId!, quantity: { gte: "20.000" } },
          data: { quantity: { decrement: "20.000" } },
        });
        if (stock.count !== 1) throw new Error("INSUFFICIENT_STOCK");
        return attempted;
      }, { isolationLevel: "Serializable" }),
      /INSUFFICIENT_STOCK/,
    );
    assert.equal(await prisma.sale.count({ where: { branchId: branchId!, receiptNo: rejectedReceipt } }), 0);
    const unchangedStock = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { branchId_productId: { branchId: branchId!, productId: productId! } },
    });
    assert.equal(unchangedStock.quantity.toString(), "8");

    await prisma.cashMovement.createMany({
      data: [
        { shiftId: shiftId!, actorUserId: cashierId!, type: "PAID_IN", amount: "100.00", reason: "Test float top-up" },
        { shiftId: shiftId!, actorUserId: cashierId!, type: "PAID_OUT", amount: "50.00", reason: "Test petty cash" },
      ],
    });

    const paymentTotals = await prisma.payment.groupBy({
      by: ["method"],
      where: { sale: { cashierShiftId: shiftId!, status: "COMPLETED" } },
      _sum: { amount: true },
    });
    const cashSales = paymentTotals.find((row) => row.method === "CASH")?._sum.amount?.toString() ?? "0";
    const cardSales = paymentTotals.find((row) => row.method === "CARD")?._sum.amount?.toString() ?? "0";

    assert.equal(cashSales, "1200");
    assert.equal(cardSales, "300");

    const movementTotals = await prisma.cashMovement.groupBy({
      by: ["type"],
      where: { shiftId: shiftId! },
      _sum: { amount: true },
    });
    const paidIn = movementTotals.find((row) => row.type === "PAID_IN")?._sum.amount?.toString() ?? "0";
    const paidOut = movementTotals.find((row) => row.type === "PAID_OUT")?._sum.amount?.toString() ?? "0";

    const expectedCash = calculateExpectedCash({
      openingFloat: "1000.00",
      cashSales,
      paidIn,
      paidOut,
    });
    assert.equal(expectedCash, "2280.00");

    const countedCash = "2240.00";
    const variance = calculateCashVariance(countedCash, expectedCash);
    assert.equal(variance, "-10.00");

    const closed = await prisma.$transaction(async (tx) => {
      const result = await tx.cashierShift.updateMany({
        where: { id: shiftId!, status: "OPEN" },
        data: {
          status: "CLOSED",
          closedById: cashierId!,
          closedAt: new Date(),
          countedCash,
          expectedCash,
          variance,
        },
      });
      assert.equal(result.count, 1);
      await tx.auditEvent.create({
        data: {
          organizationId: organizationId!,
          branchId: branchId!,
          actorUserId: cashierId!,
          action: "cashier_shift.closed",
          entityType: "CashierShift",
          entityId: shiftId!,
          metadata: { expectedCash, countedCash, variance },
        },
      });
      return tx.cashierShift.findUniqueOrThrow({ where: { id: shiftId! } });
    });

    assert.equal(closed.status, "CLOSED");
    assert.equal(closed.expectedCash?.toString(), "2280");
    assert.equal(closed.variance?.toString(), "-10");

    const audit = await prisma.auditEvent.findFirst({
      where: { organizationId: organizationId!, action: "cashier_shift.closed", entityId: shiftId! },
    });
    assert.ok(audit, "shift close must write an audit record");

    const reopened = await prisma.cashierShift.create({
      data: { organizationId: organizationId!, branchId: branchId!, cashierUserId: cashierId!, openedById: cashierId!, openingFloat: "500.00" },
    });
    assert.equal(reopened.status, "OPEN");

    const persistedSale = await prisma.sale.findUniqueOrThrow({
      where: { id: sale.id },
      include: { payments: true },
    });
    assert.equal(persistedSale.cashierShiftId, shiftId);
    assert.equal(persistedSale.payments.length, 2);
    const persistedCheckout = await prisma.sale.findUniqueOrThrow({ where: { id: checkoutSale.id }, include: { lines: true, payments: true } });
    assert.equal(persistedCheckout.lines.length, 1);
    assert.equal(persistedCheckout.payments.length, 1);
  } finally {
    if (shiftId) {
      await prisma.cashierShift.deleteMany({ where: { id: shiftId } });
    }
    if (branchId) {
      await prisma.sale.deleteMany({ where: { branchId: branchId! } });
      await prisma.inventoryMovement.deleteMany({ where: { branchId: branchId! } });
      await prisma.inventoryBalance.deleteMany({ where: { branchId: branchId! } });
      if (productId) await prisma.product.deleteMany({ where: { id: productId } });
      await prisma.cashierShift.deleteMany({ where: { branchId: branchId! } });
      await prisma.branch.deleteMany({ where: { id: branchId } });
    }
    if (cashierId) await prisma.user.deleteMany({ where: { id: cashierId } });
    if (organizationId) await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.$disconnect();
  }
});
