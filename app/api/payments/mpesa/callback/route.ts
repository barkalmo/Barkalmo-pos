import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { darajaStkQuery, decryptMpesaSecret, normalizeKenyanPhone } from "@/lib/payments/mpesa-daraja";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CallbackItem = { Name?: string; Value?: string | number };
type StkCallback = {
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResultCode?: number;
  ResultDesc?: string;
  CallbackMetadata?: { Item?: CallbackItem[] };
};

function accepted() {
  return NextResponse.json({ ResultCode: 0, ResultDesc: "Accepted" }, { status: 200, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try { body = await request.json(); } catch { return accepted(); }
  const callback = (body as { Body?: { stkCallback?: StkCallback } } | null)?.Body?.stkCallback;
  const checkoutRequestId = typeof callback?.CheckoutRequestID === "string" ? callback.CheckoutRequestID : "";
  if (!checkoutRequestId || checkoutRequestId.length > 120 || typeof callback?.ResultCode !== "number") return accepted();

  try {
    const payment = await prisma.mpesaPayment.findUnique({ where: { checkoutRequestId } });
    if (!payment || payment.status !== "PENDING") return accepted();
    if (typeof callback?.MerchantRequestID !== "string" || callback.MerchantRequestID !== payment.merchantRequestId) return accepted();

    const resultDescription = typeof callback.ResultDesc === "string" ? callback.ResultDesc.slice(0, 500) : "";
    if (callback.ResultCode !== 0) {
      await prisma.$transaction(async tx => {
        const changed = await tx.mpesaPayment.updateMany({
          where: { id: payment.id, status: "PENDING" },
          data: { status: "FAILED", resultCode: callback.ResultCode, resultDescription, callbackReceivedAt: new Date() },
        });
        if (changed.count !== 1) return;
        await tx.onlineOrder.updateMany({
          where: { id: payment.onlineOrderId, organizationId: payment.organizationId, branchId: payment.branchId, paymentStatus: "PENDING" },
          data: { paymentStatus: "FAILED" },
        });
        await tx.auditEvent.create({ data: {
          organizationId: payment.organizationId, branchId: payment.branchId, actorUserId: payment.initiatedById,
          action: "online_order.mpesa_payment_failed", entityType: "MpesaPayment", entityId: payment.id,
          metadata: { checkoutRequestId, resultCode: callback.ResultCode, resultDescription },
        } });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return accepted();
    }

    const savedConfig = await prisma.mpesaConfiguration.findUnique({ where: { organizationId: payment.organizationId } });
    if (!savedConfig?.enabled) throw new Error("M-Pesa configuration is unavailable for callback verification.");
    const verified = await darajaStkQuery({
      businessShortCode: savedConfig.businessShortCode,
      transactionType: savedConfig.transactionType as "CustomerPayBillOnline" | "CustomerBuyGoodsOnline",
      environment: savedConfig.environment as "SANDBOX" | "PRODUCTION",
      consumerKey: decryptMpesaSecret(savedConfig.consumerKeyCiphertext),
      consumerSecret: decryptMpesaSecret(savedConfig.consumerSecretCiphertext),
      passkey: decryptMpesaSecret(savedConfig.passkeyCiphertext),
    }, checkoutRequestId);
    if (verified.merchantRequestId !== payment.merchantRequestId || verified.resultCode !== "0") {
      await prisma.mpesaPayment.updateMany({
        where: { id: payment.id, status: "PENDING" },
        data: {
          status: verified.resultCode === "4999" ? "PENDING" : "FAILED",
          resultCode: Number(verified.resultCode),
          resultDescription: verified.resultDescription.slice(0, 500),
          callbackReceivedAt: new Date(),
        },
      });
      return verified.resultCode === "4999"
        ? NextResponse.json({ ResultCode: 1, ResultDesc: "Payment is still processing." }, { status: 503 })
        : accepted();
    }

    const metadata = callback.CallbackMetadata?.Item ?? [];
    const values = new Map(metadata.filter(item => typeof item.Name === "string").map(item => [item.Name as string, item.Value]));
    const amount = Number(values.get("Amount"));
    const receipt = values.get("MpesaReceiptNumber");
    const phone = values.get("PhoneNumber");
    const normalizedPhone = typeof phone === "string" || typeof phone === "number" ? normalizeKenyanPhone(String(phone)) : null;
    const receiptNumber = typeof receipt === "string" ? receipt.trim().toUpperCase() : "";
    if (!Number.isFinite(amount) || amount !== payment.amount.toNumber() || !normalizedPhone || normalizedPhone !== payment.phoneNumber || !/^[A-Z0-9]{6,32}$/.test(receiptNumber)) {
      await prisma.mpesaPayment.updateMany({
        where: { id: payment.id, status: "PENDING" },
        data: { status: "FAILED", resultCode: -1, resultDescription: "Callback details did not match the original payment request.", callbackReceivedAt: new Date() },
      });
      return accepted();
    }

    const existingReceipt = await prisma.mpesaPayment.findFirst({
      where: { mpesaReceiptNumber: receiptNumber, id: { not: payment.id } },
      select: { id: true },
    });
    if (existingReceipt) {
      await prisma.mpesaPayment.updateMany({
        where: { id: payment.id, status: "PENDING" },
        data: { status: "DUPLICATE", resultCode: 0, resultDescription: "M-Pesa receipt was already reconciled to another payment.", callbackReceivedAt: new Date() },
      });
      return accepted();
    }

    await prisma.$transaction(async tx => {
      const current = await tx.mpesaPayment.findFirst({ where: { id: payment.id, status: "PENDING" } });
      if (!current) return;
      const order = await tx.onlineOrder.findFirst({
        where: {
          id: payment.onlineOrderId, organizationId: payment.organizationId, branchId: payment.branchId,
          status: { not: "CANCELLED" }, paymentStatus: { in: ["PENDING", "FAILED"] },
        },
        select: { id: true, total: true },
      });
      if (!order || !order.total.equals(payment.amount)) {
        await tx.mpesaPayment.update({ where: { id: payment.id }, data: {
          status: "DUPLICATE", mpesaReceiptNumber: receiptNumber, resultCode: 0,
          resultDescription: "Order is no longer eligible for payment reconciliation.", callbackReceivedAt: new Date(),
        } });
        await tx.auditEvent.create({ data: {
          organizationId: payment.organizationId, branchId: payment.branchId, actorUserId: payment.initiatedById,
          action: "online_order.mpesa_payment_not_applied", entityType: "MpesaPayment", entityId: payment.id,
          metadata: { checkoutRequestId, receiptNumber, reason: "Order not eligible or amount changed" },
        } });
        return;
      }

      const updatedOrder = await tx.onlineOrder.updateMany({
        where: {
          id: order.id, organizationId: payment.organizationId, branchId: payment.branchId,
          status: { not: "CANCELLED" }, paymentStatus: { in: ["PENDING", "FAILED"] },
        },
        data: {
          paymentStatus: "PAID_VERIFIED", paymentMethod: "MOBILE_MONEY",
          paymentReference: receiptNumber, paymentVerifiedAt: new Date(),
        },
      });
      if (updatedOrder.count !== 1) {
        await tx.mpesaPayment.update({ where: { id: payment.id }, data: {
          status: "DUPLICATE", mpesaReceiptNumber: receiptNumber, resultCode: 0,
          resultDescription: "Order payment was already reconciled.", callbackReceivedAt: new Date(),
        } });
        return;
      }

      await tx.mpesaPayment.update({ where: { id: payment.id }, data: {
        status: "SUCCESS", mpesaReceiptNumber: receiptNumber, resultCode: 0,
        resultDescription, callbackReceivedAt: new Date(),
      } });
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
      const journalReference = "ONLINE-MPESA-" + payment.id;
      await tx.journalEntry.create({ data: {
        organizationId: payment.organizationId, branchId: payment.branchId, reference: journalReference,
        description: "M-Pesa online order " + order.id.slice(-8).toUpperCase(),
        entryDate: new Date(paymentDate.toISOString().slice(0, 10) + "T00:00:00.000Z"),
        createdById: payment.initiatedById,
        lines: { create: [
          { accountId: cashAccount.id, debit: order.total, credit: new Prisma.Decimal(0) },
          { accountId: salesAccount.id, debit: new Prisma.Decimal(0), credit: order.total },
        ] },
      } });
      await tx.financeEntry.create({ data: {
        organizationId: payment.organizationId, branchId: payment.branchId, type: "INCOME",
        category: "Online sales", description: "M-Pesa online order " + order.id.slice(-8).toUpperCase(),
        amount: order.total, paymentMethod: "MOBILE_MONEY", reference: receiptNumber,
        entryDate: new Date(paymentDate.toISOString().slice(0, 10) + "T00:00:00.000Z"),
        createdById: payment.initiatedById,
      } });
      await tx.auditEvent.create({ data: {
        organizationId: payment.organizationId, branchId: payment.branchId, actorUserId: payment.initiatedById,
        action: "online_order.mpesa_payment_verified", entityType: "OnlineOrder", entityId: order.id,
        metadata: { receiptNumber, checkoutRequestId, amount: payment.amount.toString(), journalReference },
      } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return accepted();
  } catch {
    return NextResponse.json({ ResultCode: 1, ResultDesc: "Payment callback could not be processed." }, { status: 500 });
  }
}
