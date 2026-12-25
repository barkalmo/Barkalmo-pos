import assert from "node:assert/strict";
import test from "node:test";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";

const connectionString = process.env.DATABASE_URL;

test("sale returns restore stock to the original lot and track partial then full refunds", {
  skip: !connectionString ? "DATABASE_URL is not configured; PostgreSQL integration test skipped" : false,
}, async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: connectionString! }) });
  let organizationId: string | undefined;
  let branchId: string | undefined;
  let userId: string | undefined;
  let productId: string | undefined;
  let saleId: string | undefined;
  let lotId: string | undefined;
  let shiftId: string | undefined;

  try {
    const organization = await prisma.organization.create({
      data: { name: "Sale return integration", slug: `sale-return-${Date.now()}-${Math.random().toString(16).slice(2)}` },
    });
    organizationId = organization.id;
    const branch = await prisma.branch.create({
      data: { organizationId: organizationId!, name: "Returns branch", code: "RET-01" },
    });
    branchId = branch.id;
    const user = await prisma.user.create({
      data: { email: `returns-${Date.now()}-${Math.random().toString(16).slice(2)}@example.test`, displayName: "Return Processor" },
    });
    userId = user.id;
    const shift = await prisma.cashierShift.create({
      data: { organizationId: organizationId!, branchId: branchId!, cashierUserId: userId!, openedById: userId!, openingFloat: "500.00" },
    });
    shiftId = shift.id;
    const product = await prisma.product.create({
      data: { organizationId: organizationId!, name: "Returnable item", sku: `RET-${Date.now()}`, unitPrice: "50.00", quantityScale: 0, trackInventory: true },
    });
    productId = product.id;
    await prisma.inventoryBalance.create({ data: { branchId: branchId!, productId: productId!, quantity: "8.000" } });
    const lot = await prisma.inventoryLot.create({
      data: { organizationId: organizationId!, branchId: branchId!, productId: productId!, lotCode: "ORIGINAL-LOT", receivedQuantity: "10.000", remainingQuantity: "8.000" },
    });
    lotId = lot.id;
    const sale = await prisma.sale.create({
      data: {
        branchId: branchId!, receiptNo: `RET-SALE-${Date.now()}`, status: "COMPLETED",
        subtotal: "100.00", grandTotal: "100.00",
        lines: { create: [{ productId: productId!, quantity: "2.000", unitPrice: "50.00", lineTotal: "100.00" }] },
        payments: { create: { method: "CASH", amount: "100.00" } },
      },
      include: { lines: true },
    });
    saleId = sale.id;
    const saleLine = sale.lines[0];
    await prisma.inventoryLotAllocation.create({ data: { lotId: lotId!, saleLineId: saleLine.id, quantity: "2.000" } });

    for (const [index, key] of ["return-test-key-0001", "return-test-key-0002"].entries()) {
      await prisma.$transaction(async tx => {
        const record = await tx.saleReturn.create({
          data: {
            organizationId: organizationId!, branchId: branchId!, saleId: saleId!,
            reference: `RET-TEST-${index + 1}`, idempotencyKey: key,
            reason: "Integration test return", refundMethod: "CASH", total: "50.00", processedById: userId!,
            lines: { create: [{ saleLineId: saleLine.id, quantity: "1.000", refundAmount: "50.00" }] },
          },
          include: { lines: true },
        });
        await tx.inventoryBalance.update({
          where: { branchId_productId: { branchId: branchId!, productId: productId! } },
          data: { quantity: { increment: "1.000" } },
        });
        const movement = await tx.inventoryMovement.create({
          data: {
            organizationId: organizationId!, branchId: branchId!, productId: productId!, actorUserId: userId!,
            type: "RETURN", quantity: "1.000", referenceType: "SALE_RETURN", referenceId: record.id,
            idempotencyKey: `return-test:${index}:${productId}`, note: "Test return",
          },
        });
        await tx.inventoryLot.update({ where: { id: lotId! }, data: { remainingQuantity: { increment: "1.000" } } });
        await tx.saleReturnLotAllocation.create({
          data: { returnLineId: record.lines[0].id, lotId: lotId!, quantity: "1.000" },
        });
        await tx.inventoryLotAllocation.create({
          data: { lotId: lotId!, inventoryMovementId: movement.id, quantity: "1.000" },
        });
        await tx.cashMovement.create({
          data: { shiftId: shiftId!, actorUserId: userId!, type: "PAID_OUT", amount: "50.00", reason: "Customer refund test" },
        });
        await tx.sale.update({
          where: { id: saleId! },
          data: { status: index === 0 ? "PARTIALLY_REFUNDED" : "REFUNDED" },
        });
      }, { isolationLevel: "Serializable" });
    }

    const balance = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { branchId_productId: { branchId: branchId!, productId: productId! } },
    });
    const restoredLot = await prisma.inventoryLot.findUniqueOrThrow({ where: { id: lotId! } });
    const persistedSale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId! } });
    const refunds = await prisma.saleReturn.aggregate({ where: { saleId: saleId! }, _sum: { total: true } });
    const returns = await prisma.inventoryMovement.aggregate({
      where: { referenceType: "SALE_RETURN", referenceId: { not: null }, productId: productId! },
      _sum: { quantity: true },
    });

    assert.equal(balance.quantity.toString(), "10");
    assert.equal(restoredLot.remainingQuantity.toString(), "10");
    assert.equal(persistedSale.status, "REFUNDED");
    assert.equal(refunds._sum.total?.toString(), "100");
    assert.equal(returns._sum.quantity?.toString(), "2");
    assert.equal(await prisma.saleReturnLotAllocation.count({ where: { lotId: lotId! } }), 2);
    const cashRefunds = await prisma.cashMovement.aggregate({ where: { shiftId: shiftId!, type: "PAID_OUT" }, _sum: { amount: true } });
    assert.equal(cashRefunds._sum.amount?.toString(), "100");
  } finally {
    if (organizationId) await prisma.saleReturn.deleteMany({ where: { organizationId } });
    if (shiftId) {
      await prisma.cashMovement.deleteMany({ where: { shiftId } });
      await prisma.cashierShift.deleteMany({ where: { id: shiftId } });
    }
    if (branchId) {
      await prisma.inventoryLotAllocation.deleteMany({ where: { lot: { branchId } } });
      await prisma.sale.deleteMany({ where: { branchId } });
      await prisma.inventoryMovement.deleteMany({ where: { branchId } });
      await prisma.inventoryLot.deleteMany({ where: { branchId } });
      await prisma.inventoryBalance.deleteMany({ where: { branchId } });
      await prisma.branch.deleteMany({ where: { id: branchId } });
    }
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    if (organizationId) await prisma.organization.deleteMany({ where: { id: organizationId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  }
});
