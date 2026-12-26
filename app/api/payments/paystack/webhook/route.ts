import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { decryptMpesaSecret } from "@/lib/payments/mpesa-daraja";
import { verifyPaystackTransaction, verifyPaystackWebhookSignature } from "@/lib/payments/paystack";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PaystackEvent = {
  event?: string;
  data?: {
    reference?: string;
    metadata?: Record<string, unknown> | string | null;
    channel?: string;
  };
};

function metadataObject(value: unknown) {
  if (typeof value === "string") {
    try { return JSON.parse(value) as Record<string, unknown>; } catch { return null; }
  }
  return value && typeof value === "object" ? value as Record<string, unknown> : null;
}

function paymentMethod(channel: string | undefined) {
  if (channel === "card") return "CARD" as const;
  if (channel === "mobile_money") return "MOBILE_MONEY" as const;
  return "BANK_TRANSFER" as const;
}

async function finalizePosSalePayment(payment: {
  id: string; organizationId: string; branchId: string; saleId: string; initiatedById: string;
  reference: string; amount: Prisma.Decimal; currencyCode: string;
}, method: "CARD" | "MOBILE_MONEY" | "BANK_TRANSFER") {
  await prisma.$transaction(async tx => {
    const currentPayment = await tx.paystackPayment.findFirst({ where: { id: payment.id, status: "PENDING" } });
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

export async function POST(request: NextRequest) {
  const rawBody = Buffer.from(await request.arrayBuffer());
  let event: PaystackEvent;
  try {
    event = JSON.parse(rawBody.toString("utf8")) as PaystackEvent;
  } catch {
    return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  }

  const reference = typeof event.data?.reference === "string" ? event.data.reference : "";
  const metadata = metadataObject(event.data?.metadata);
  const organizationId = typeof metadata?.organizationId === "string" ? metadata.organizationId : "";
  if (!reference || !organizationId) {
    return NextResponse.json({ error: "Webhook payment metadata is incomplete." }, { status: 400 });
  }

  try {
    const configuration = await prisma.paystackConfiguration.findUnique({ where: { organizationId } });
    if (!configuration) return NextResponse.json({ error: "Provider configuration not found." }, { status: 404 });

    const secretKey = decryptMpesaSecret(configuration.secretKeyCiphertext);
    const webhookSecret = configuration.webhookSecretCiphertext
      ? decryptMpesaSecret(configuration.webhookSecretCiphertext)
      : null;
    const valid = verifyPaystackWebhookSignature({
      rawBody,
      paystackSignature: request.headers.get("paystack-signature"),
      legacySignature: request.headers.get("x-paystack-signature"),
      secretKey,
      webhookSecret,
    });
    if (!valid) return NextResponse.json({ error: "Invalid Paystack signature." }, { status: 401 });

    if (event.event !== "charge.success" && event.event !== "charge.failed") {
      return NextResponse.json({ received: true }, { status: 200 });
    }

    const payment = await prisma.paystackPayment.findUnique({ where: { reference } });
    if (!payment || payment.organizationId !== organizationId) {
      return NextResponse.json({ received: true }, { status: 200 });
    }
    if (payment.status !== "PENDING") {
      return NextResponse.json({ received: true }, { status: 200 });
    }

    const verified = await verifyPaystackTransaction(secretKey, reference);
    if (
      verified.reference !== reference ||
      verified.currency !== payment.currencyCode ||
      !Number.isSafeInteger(verified.amount) ||
      verified.amount !== payment.amount.mul(100).toNumber()
    ) {
      return NextResponse.json({ error: "Verified transaction does not match the payment record." }, { status: 409 });
    }

    const verifiedMetadata = metadataObject(verified.metadata);
    if (
      verifiedMetadata?.organizationId !== payment.organizationId ||
      verifiedMetadata?.branchId !== payment.branchId ||
      (payment.saleId
        ? verifiedMetadata?.saleId !== payment.saleId || verifiedMetadata?.paymentType !== "POS_SALE"
        : verifiedMetadata?.orderId !== payment.onlineOrderId)
    ) {
      return NextResponse.json({ error: "Verified transaction metadata does not match the payment record." }, { status: 409 });
    }

    if (verified.status !== "success" || event.event === "charge.failed") {
      await prisma.$transaction(async tx => {
        const changed = await tx.paystackPayment.updateMany({
          where: { id: payment.id, status: "PENDING" },
          data: {
            status: "FAILED",
            resultDescription: "Paystack reports that the transaction did not complete successfully.",
            callbackReceivedAt: new Date(),
          },
        });
        if (changed.count !== 1) return;
        if (payment.onlineOrderId) {
          await tx.onlineOrder.updateMany({
            where: {
              id: payment.onlineOrderId,
              organizationId: payment.organizationId,
              branchId: payment.branchId,
              paymentReference: reference,
              paymentStatus: "PENDING",
            },
            data: { paymentStatus: "FAILED" },
          });
        }
        if (payment.saleId) {
          await tx.sale.updateMany({ where: { id: payment.saleId, branchId: payment.branchId, status: "DRAFT" }, data: { status: "VOIDED" } });
          await tx.promotionRedemption.deleteMany({ where: { saleId: payment.saleId } });
          const redemption = await tx.loyaltyTransaction.findFirst({ where: { saleId: payment.saleId, type: "REDEEM" } });
          if (redemption) await tx.loyaltyTransaction.create({ data: {
            organizationId: payment.organizationId,
            customerId: redemption.customerId,
            saleId: payment.saleId,
            type: "EARN",
            points: Math.abs(redemption.points),
            note: "Restored loyalty points after failed Paystack POS payment.",
            idempotencyKey: "SALE:" + payment.saleId + ":REDEEM-REVERSAL",
          } });
        }
        await tx.auditEvent.create({
          data: {
            organizationId: payment.organizationId,
            branchId: payment.branchId,
            actorUserId: payment.initiatedById,
            action: payment.saleId ? "sale.paystack_payment_failed" : "online_order.paystack_payment_failed",
            entityType: "PaystackPayment",
            entityId: payment.id,
            metadata: { reference, resultDescription: "Paystack transaction failed." },
          },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return NextResponse.json({ received: true }, { status: 200 });
    }

    const channel = typeof verifiedMetadata?.channel === "string" ? verifiedMetadata.channel : event.data?.channel;
    if (payment.saleId) {
      try {
        await finalizePosSalePayment(payment as typeof payment & { saleId: string }, paymentMethod(channel));
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Paid POS sale requires manual reconciliation.";
        await prisma.$transaction(async tx => {
          const changed = await tx.paystackPayment.updateMany({
            where: { id: payment.id, status: "PENDING" },
            data: { status: "DUPLICATE", resultDescription: reason.slice(0, 500), callbackReceivedAt: new Date() },
          });
          if (changed.count) {
            await tx.auditEvent.create({
              data: {
                organizationId: payment.organizationId,
                branchId: payment.branchId,
                actorUserId: payment.initiatedById,
                action: "sale.paystack_payment_reconciliation_required",
                entityType: "Sale",
                entityId: payment.saleId,
                metadata: { reference, reason: reason.slice(0, 300) },
              },
            });
          }
        });
      }
      return NextResponse.json({ received: true }, { status: 200 });
    }

    if (!payment.onlineOrderId) return NextResponse.json({ error: "Payment record has no eligible order reference." }, { status: 409 });

    await prisma.$transaction(async tx => {
      const current = await tx.paystackPayment.findFirst({ where: { id: payment.id, status: "PENDING" } });
      if (!current) return;

      const order = await tx.onlineOrder.findFirst({
        where: {
          id: payment.onlineOrderId,
          organizationId: payment.organizationId,
          branchId: payment.branchId,
          status: { not: "CANCELLED" },
          paymentStatus: { in: ["PENDING", "FAILED"] },
          paymentReference: reference,
        },
        select: { id: true, total: true },
      });

      if (!order || !order.total.equals(payment.amount)) {
        await tx.paystackPayment.update({
          where: { id: payment.id },
          data: {
            status: "DUPLICATE",
            resultDescription: "Order is no longer eligible for payment reconciliation.",
            callbackReceivedAt: new Date(),
          },
        });
        await tx.auditEvent.create({
          data: {
            organizationId: payment.organizationId,
            branchId: payment.branchId,
            actorUserId: payment.initiatedById,
            action: "online_order.paystack_payment_not_applied",
            entityType: "PaystackPayment",
            entityId: payment.id,
            metadata: { reference, reason: "Order not eligible or amount changed." },
          },
        });
        return;
      }

      const method = paymentMethod(channel);
      const updatedOrder = await tx.onlineOrder.updateMany({
        where: {
          id: order.id,
          organizationId: payment.organizationId,
          branchId: payment.branchId,
          paymentReference: reference,
          status: { not: "CANCELLED" },
          paymentStatus: { in: ["PENDING", "FAILED"] },
        },
        data: {
          paymentStatus: "PAID_VERIFIED",
          paymentMethod: method,
          paymentReference: reference,
          paymentVerifiedAt: new Date(),
        },
      });
      if (updatedOrder.count !== 1) {
        await tx.paystackPayment.update({
          where: { id: payment.id },
          data: {
            status: "DUPLICATE",
            resultDescription: "Order payment was already reconciled.",
            callbackReceivedAt: new Date(),
          },
        });
        return;
      }

      await tx.paystackPayment.update({
        where: { id: payment.id },
        data: { status: "SUCCESS", resultDescription: "Paystack payment verified.", callbackReceivedAt: new Date() },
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
      const journalReference = "ONLINE-PAYSTACK-" + payment.id;
      await tx.journalEntry.create({
        data: {
          organizationId: payment.organizationId,
          branchId: payment.branchId,
          reference: journalReference,
          description: "Paystack online order " + order.id.slice(-8).toUpperCase(),
          entryDate: new Date(paymentDate.toISOString().slice(0, 10) + "T00:00:00.000Z"),
          createdById: payment.initiatedById,
          lines: { create: [
            { accountId: cashAccount.id, debit: order.total, credit: new Prisma.Decimal(0) },
            { accountId: salesAccount.id, debit: new Prisma.Decimal(0), credit: order.total },
          ] },
        },
      });
      await tx.financeEntry.create({
        data: {
          organizationId: payment.organizationId,
          branchId: payment.branchId,
          type: "INCOME",
          category: "Online sales",
          description: "Paystack online order " + order.id.slice(-8).toUpperCase(),
          amount: order.total,
          paymentMethod: method,
          reference,
          entryDate: new Date(paymentDate.toISOString().slice(0, 10) + "T00:00:00.000Z"),
          createdById: payment.initiatedById,
        },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: payment.organizationId,
          branchId: payment.branchId,
          actorUserId: payment.initiatedById,
          action: "online_order.paystack_payment_verified",
          entityType: "OnlineOrder",
          entityId: order.id,
          metadata: { reference, amount: payment.amount.toString(), currencyCode: payment.currencyCode, journalReference },
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json({ received: true }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Paystack webhook could not be reconciled." }, { status: 500 });
  }
}
