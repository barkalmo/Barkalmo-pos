import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { darajaStkPush, decimalToWholeKes, decryptMpesaSecret, normalizeKenyanPhone } from "@/lib/payments/mpesa-daraja";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function failure(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof Error && error.message === "MPESA_PAYMENT_ALREADY_PENDING") return NextResponse.json({ error: "An M-Pesa prompt is already pending for this order. Wait for its callback before starting another payment." }, { status: 409 });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "This M-Pesa request has already been submitted. Refresh the order." }, { status: 409 });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "The order payment changed concurrently. Refresh and retry." }, { status: 409 });
  return NextResponse.json({ error: "Unable to process the M-Pesa payment request." }, { status: 500 });
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; orderId: string }> }) {
  const { slug, branchId, orderId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "online_orders.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const payments = await prisma.mpesaPayment.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId, onlineOrderId: orderId },
      orderBy: { createdAt: "desc" }, take: 10,
      select: { id: true, amount: true, phoneNumber: true, status: true, mpesaReceiptNumber: true, resultDescription: true, createdAt: true, callbackReceivedAt: true },
    });
    return NextResponse.json({ payments: payments.map(payment => ({
      ...payment, amount: payment.amount.toString(), createdAt: payment.createdAt.toISOString(),
      callbackReceivedAt: payment.callbackReceivedAt?.toISOString() ?? null,
    })) });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; orderId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, orderId } = await params;
  let payload: Record<string, unknown>;
  try { payload = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 }); }
  const phoneNumber = typeof payload.phoneNumber === "string" ? normalizeKenyanPhone(payload.phoneNumber) : null;
  const idempotencyKey = typeof payload.idempotencyKey === "string" ? payload.idempotencyKey.trim() : "";
  if (!phoneNumber || !/^[A-Za-z0-9_-]{16,120}$/.test(idempotencyKey)) {
    return NextResponse.json({ error: "Enter a valid Kenyan mobile number and request reference." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "online_orders.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const platformProvider = await prisma.platformPaymentProvider.findUnique({ where: { provider: "MPESA" } });
    if (platformProvider?.enabled === false) return NextResponse.json({ error: "M-Pesa is temporarily unavailable at platform level." }, { status: 409 });
    const previous = await prisma.mpesaPayment.findUnique({ where: { organizationId_idempotencyKey: { organizationId: actor.organizationId, idempotencyKey } } });
    if (previous) {
      if (previous.onlineOrderId !== orderId || previous.phoneNumber !== phoneNumber) return NextResponse.json({ error: "The request reference was already used for a different payment." }, { status: 409 });
      return NextResponse.json({ payment: { id: previous.id, status: previous.status, checkoutRequestId: previous.checkoutRequestId }, reused: true }, { status: 202 });
    }
    const [order, savedConfig] = await Promise.all([
      prisma.onlineOrder.findFirst({
        where: { id: orderId, organizationId: actor.organizationId, branchId: actor.branchId },
        select: { id: true, total: true, status: true, paymentStatus: true },
      }),
      prisma.mpesaConfiguration.findUnique({ where: { organizationId: actor.organizationId } }),
    ]);
    if (!order) return NextResponse.json({ error: "Online order not found in this branch." }, { status: 404 });
    if (order.status === "CANCELLED" || order.paymentStatus === "PAID_VERIFIED" || order.paymentStatus === "PARTIALLY_REFUNDED" || order.paymentStatus === "REFUNDED") {
      return NextResponse.json({ error: "This order is not eligible for a new M-Pesa payment." }, { status: 409 });
    }
    const amount = decimalToWholeKes(order.total);
    if (amount === null) return NextResponse.json({ error: "M-Pesa STK Push requires a whole-KES order total within the supported transaction limit." }, { status: 400 });
    if (!savedConfig?.enabled) return NextResponse.json({ error: "M-Pesa is not configured for this organisation." }, { status: 409 });
    if (request.nextUrl.protocol !== "https:") return NextResponse.json({ error: "A public HTTPS application URL is required for the Daraja callback." }, { status: 503 });

    const payment = await prisma.$transaction(async tx => {
      // Lock the order row so two cashiers cannot launch concurrent STK prompts.
      await tx.$queryRaw`SELECT "id" FROM "OnlineOrder" WHERE "id" = ${order.id} AND "organizationId" = ${actor.organizationId} AND "branchId" = ${actor.branchId} FOR UPDATE`;
      const pending = await tx.mpesaPayment.findFirst({
        where: { organizationId: actor.organizationId, branchId: actor.branchId, onlineOrderId: order.id, status: "PENDING" },
        select: { id: true },
      });
      if (pending) throw new Error("MPESA_PAYMENT_ALREADY_PENDING");
      return tx.mpesaPayment.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, onlineOrderId: order.id,
        initiatedById: actor.userId, idempotencyKey, amount: order.total, phoneNumber, status: "PENDING",
      } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    try {
      const configuration = {
        businessShortCode: savedConfig.businessShortCode,
        transactionType: savedConfig.transactionType as "CustomerPayBillOnline" | "CustomerBuyGoodsOnline",
        environment: savedConfig.environment as "SANDBOX" | "PRODUCTION",
        consumerKey: decryptMpesaSecret(savedConfig.consumerKeyCiphertext),
        consumerSecret: decryptMpesaSecret(savedConfig.consumerSecretCiphertext),
        passkey: decryptMpesaSecret(savedConfig.passkeyCiphertext),
      };
      const reference = order.id.slice(-8).toUpperCase();
      const result = await darajaStkPush(configuration, {
        phoneNumber, amount, accountReference: reference,
        transactionDesc: "ORDER" + reference.slice(-7),
        callbackUrl: new URL("/api/payments/mpesa/callback", request.nextUrl.origin).toString(),
      });
      const updated = await prisma.mpesaPayment.update({
        where: { id: payment.id },
        data: { merchantRequestId: result.merchantRequestId, checkoutRequestId: result.checkoutRequestId },
      });
      return NextResponse.json({
        payment: { id: updated.id, status: updated.status, checkoutRequestId: updated.checkoutRequestId },
        message: result.customerMessage,
      }, { status: 202 });
    } catch (error) {
      const description = error instanceof Error ? error.message : "Daraja payment request failed.";
      await prisma.mpesaPayment.update({ where: { id: payment.id }, data: { status: "FAILED", resultDescription: description.slice(0, 500) } });
      return NextResponse.json({ error: description }, { status: 502 });
    }
  } catch (error) { return failure(error); }
}
