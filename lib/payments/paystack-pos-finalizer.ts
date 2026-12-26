import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export async function finalizePosSalePayment(payment: {
  id: string; organizationId: string; branchId: string; saleId: string; initiatedById: string;
  reference: string; amount: Prisma.Decimal; currencyCode: string;
}, method: "CARD" | "MOBILE_MONEY" | "BANK_TRANSFER", allowDuplicate = false) {
  await prisma.$transaction(async tx => {
    const currentPayment = await tx.paystackPayment.findFirst({ where: { id: payment.id, status: allowDuplicate ? "DUPLICATE" : "PENDING" } });
    if (!currentPayment) return;

    const sale = await tx.sale.findFirst({
      where: {
        id: payment.saleId,
        branchId: payment.branchId,
        status: "DRAFT",
        branch: { organizationId: payment.organizationId },
      },
      include: {
        lines: {
          include: { product: { select: { id: true, name: true, trackInventory: true } } },
        },
      },
    });
    if (!sale || !sale.grandTotal.equals(payment.amount)) {
      throw new Error("POS sale is no longer eligible for Paystack reconciliation.");
    }

    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    for (const line of sale.lines) {
      if (!line.product.trackInventory) continue;
      const activeReservations = await tx.onlineStockReservation.aggregate({
        where: {
          organizationId: payment.organizationId,
          branchId: payment.branchId,
          productId: line.productId,
          status: "ACTIVE",
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        _sum: { quantity: true },
      });
      const requiredBalance = line.quantity.plus(activeReservations._sum.quantity ?? new Prisma.Decimal(0));
      const changed = await tx.inventoryBalance.updateMany({
        where: { branchId: payment.branchId, productId: line.productId, quantity: { gte: requiredBalance } },
        data: { quantity: { decrement: line.quantity } },
      });
      if (changed.count !== 1) throw new Error("Insufficient stock to complete paid POS sale for " + line.product.name + ".");

      const lots = await tx.inventoryLot.findMany({
        where: {
          organizationId: payment.organizationId,
          branchId: payment.branchId,
          productId: line.productId,
          remainingQuantity: { gt: 0 },
          OR: [{ expiryDate: null }, { expiryDate: { gte: todayUtc } }],
        },
        orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }, { id: "asc" }],
        select: { id: true, remainingQuantity: true },
      });
      let outstanding = line.quantity;
      const allocations: { lotId: string; quantity: Prisma.Decimal }[] = [];
      for (const lot of lots) {
        if (!outstanding.isPositive()) break;
        const take = Prisma.Decimal.min(outstanding, lot.remainingQuantity);
        const reserved = await tx.inventoryLot.updateMany({
          where: { id: lot.id, remainingQuantity: { gte: take } },
          data: { remainingQuantity: { decrement: take } },
        });
        if (reserved.count !== 1) throw new Error("Lot stock changed while completing paid POS sale.");
        allocations.push({ lotId: lot.id, quantity: take });
        outstanding = outstanding.minus(take);
      }
      if (outstanding.isPositive()) throw new Error("Traceable lot stock is insufficient to complete paid POS sale for " + line.product.name + ".");

      const movement = await tx.inventoryMovement.create({
        data: {
          organizationId: payment.organizationId,
          branchId: payment.branchId,
          productId: line.productId,
          actorUserId: payment.initiatedById,
          type: "SALE",
          quantity: line.quantity.negated(),
          referenceType: "SALE",
          referenceId: sale.id,
          idempotencyKey: "SALE:" + sale.id + ":" + line.productId,
          note: "Paystack POS receipt " + sale.receiptNo,
        },
        select: { id: true },
      });
      await tx.inventoryLotAllocation.createMany({
        data: allocations.map(allocation => ({
          lotId: allocation.lotId,
          quantity: allocation.quantity,
          saleLineId: line.id,
          inventoryMovementId: movement.id,
        })),
      });
    }

    await tx.payment.create({
      data: { saleId: sale.id, method, amount: sale.grandTotal, reference: payment.reference },
    });
    await tx.sale.update({ where: { id: sale.id }, data: { status: "COMPLETED" } });
    await tx.paystackPayment.update({
      where: { id: payment.id },
      data: { status: "SUCCESS", resultDescription: "Paystack POS payment verified.", callbackReceivedAt: new Date() },
    });

    const [cashAccount, salesAccount] = await Promise.all([
      tx.account.upsert({
        where: { organizationId_code: { organizationId: payment.organizationId, code: "1000" } },
        create: { organizationId: payment.organizationId, code: "1000", name: "Cash at bank", type: "ASSET" },
        update: {},
      }),
      tx.account.upsert({
        where: { organizationId_code: { organizationId: payment.organizationId, code: "4000" } },
        create: { organizationId: payment.organizationId, code: "4000", name: "Sales revenue", type: "INCOME" },
        update: {},
      }),
    ]);
    const paymentDate = new Date();
    const saleDate = new Date(paymentDate.toISOString().slice(0, 10) + "T00:00:00.000Z");
    const journalReference = "SALE-PAYSTACK-" + sale.id;
    await tx.journalEntry.create({
      data: {
        organizationId: payment.organizationId,
        branchId: payment.branchId,
        reference: journalReference,
        description: "Paystack POS sale " + sale.receiptNo,
        entryDate: saleDate,
        createdById: payment.initiatedById,
        lines: { create: [
          { accountId: cashAccount.id, debit: sale.grandTotal, credit: new Prisma.Decimal(0) },
          { accountId: salesAccount.id, debit: new Prisma.Decimal(0), credit: sale.grandTotal },
        ] },
      },
    });
    await tx.financeEntry.create({
      data: {
        organizationId: payment.organizationId,
        branchId: payment.branchId,
        type: "INCOME",
        category: "Sales",
        description: "Paystack POS sale " + sale.receiptNo,
        amount: sale.grandTotal,
        paymentMethod: method,
        reference: payment.reference,
        entryDate: saleDate,
        createdById: payment.initiatedById,
      },
    });
    if (sale.customerId) {
      const program = await tx.loyaltyProgram.findUnique({
        where: { organizationId: payment.organizationId },
        select: { enabled: true, earnPointsPerCurrency: true },
      });
      const pointsEarned = program?.enabled
        ? sale.grandTotal.mul(program.earnPointsPerCurrency).toDecimalPlaces(0, Prisma.Decimal.ROUND_FLOOR).toNumber()
        : 0;
      if (pointsEarned > 0) {
        await tx.loyaltyTransaction.create({ data: {
          organizationId: payment.organizationId,
          customerId: sale.customerId,
          saleId: sale.id,
          type: "EARN",
          points: pointsEarned,
          note: "Earned on Paystack POS receipt " + sale.receiptNo,
          idempotencyKey: "SALE:" + sale.id + ":EARN",
        } });
      }
    }
    await tx.auditEvent.create({
      data: {
        organizationId: payment.organizationId,
        branchId: payment.branchId,
        actorUserId: payment.initiatedById,
        action: "sale.paystack_payment_verified",
        entityType: "Sale",
        entityId: sale.id,
        metadata: {
          receiptNo: sale.receiptNo,
          reference: payment.reference,
          amount: payment.amount.toString(),
          currencyCode: payment.currencyCode,
          journalReference,
        },
      },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

