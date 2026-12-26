import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { decryptMpesaSecret } from "@/lib/payments/mpesa-daraja";
import { verifyPaystackTransaction, verifyPaystackWebhookSignature } from "@/lib/payments/paystack";
import { prisma } from "@/lib/prisma";
import { finalizePosSalePayment } from "@/lib/payments/paystack-pos-finalizer";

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
        const failedOnlineOrderId = payment.onlineOrderId;
        if (failedOnlineOrderId) {
          await tx.onlineOrder.updateMany({
            where: {
              id: failedOnlineOrderId,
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

    const onlineOrderId = payment.onlineOrderId;
    if (!onlineOrderId) return NextResponse.json({ error: "Payment record has no eligible order reference." }, { status: 409 });

    await prisma.$transaction(async tx => {
      const current = await tx.paystackPayment.findFirst({ where: { id: payment.id, status: "PENDING" } });
      if (!current) return;

      const order = await tx.onlineOrder.findFirst({
        where: {
          id: onlineOrderId,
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
