import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { decryptMpesaSecret } from "@/lib/payments/mpesa-daraja";
import { initializePaystackTransaction } from "@/lib/payments/paystack";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function failure(error: unknown) {
  if (error instanceof OrganizationContextError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
    return NextResponse.json({ error: "The order changed during checkout initialization. Refresh and retry." }, { status: 409 });
  }
  return NextResponse.json({ error: "Unable to initialize Paystack checkout." }, { status: 500 });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string; orderId: string }> },
) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }

  const { slug, branchId, orderId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "online_orders.manage")) {
      return NextResponse.json({ error: "Permission denied." }, { status: 403 });
    }

    const [platformProvider, configuration, order] = await Promise.all([
      prisma.platformPaymentProvider.findUnique({ where: { provider: "PAYSTACK" } }),
      prisma.paystackConfiguration.findUnique({ where: { organizationId: actor.organizationId } }),
      prisma.onlineOrder.findFirst({
        where: { id: orderId, organizationId: actor.organizationId, branchId: actor.branchId },
        select: {
          id: true, customerEmail: true, total: true, status: true, paymentStatus: true,
          paymentReference: true, organization: { select: { currencyCode: true } },
        },
      }),
    ]);

    if (platformProvider?.enabled === false) {
      return NextResponse.json({ error: "Paystack is temporarily unavailable at platform level." }, { status: 409 });
    }
    if (!configuration?.enabled) {
      return NextResponse.json({ error: "Paystack is not enabled for this organisation." }, { status: 409 });
    }
    if (!order) {
      return NextResponse.json({ error: "Online order not found in this branch." }, { status: 404 });
    }
    if (order.status === "CANCELLED" || ["PAID_VERIFIED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(order.paymentStatus)) {
      return NextResponse.json({ error: "This order is not eligible for a new Paystack payment." }, { status: 409 });
    }
    if (!order.customerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.customerEmail)) {
      return NextResponse.json({ error: "A valid customer email is required for Paystack checkout." }, { status: 400 });
    }
    if (!["KES", "NGN", "GHS", "ZAR", "USD"].includes(order.organization.currencyCode)) {
      return NextResponse.json({ error: "This organisation's currency is not supported by Paystack checkout." }, { status: 400 });
    }

    const amountSubunits = order.total.mul(100).toNumber();
    if (!Number.isSafeInteger(amountSubunits) || amountSubunits <= 0) {
      return NextResponse.json({ error: "The order total cannot be represented as a valid Paystack amount." }, { status: 400 });
    }

    const reference = "BK" + randomUUID().replace(/-/g, "");
    const payment = await prisma.$transaction(async tx => {
      const reserved = await tx.onlineOrder.updateMany({
        where: {
          id: order.id,
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          status: { not: "CANCELLED" },
          paymentStatus: { in: ["PENDING", "FAILED"] },
        },
        data: { paymentReference: reference },
      });
      if (reserved.count !== 1) return null;
      return tx.paystackPayment.create({ data: {
        organizationId: actor.organizationId,
        branchId: actor.branchId,
        onlineOrderId: order.id,
        initiatedById: actor.userId,
        reference,
        amount: order.total,
        currencyCode: order.organization.currencyCode,
        status: "PENDING",
      } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (!payment) {
      return NextResponse.json({ error: "The order payment is no longer available. Refresh the order." }, { status: 409 });
    }

    try {
      const initialized = await initializePaystackTransaction({
        secretKey: decryptMpesaSecret(configuration.secretKeyCiphertext),
        environment: configuration.environment as "TEST" | "LIVE",
        email: order.customerEmail,
        amountSubunits,
        currencyCode: order.organization.currencyCode,
        reference,
        callbackUrl: new URL("/api/payments/paystack/return", request.nextUrl.origin).toString(),
        metadata: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          orderId: order.id,
        },
      });
      return NextResponse.json({
        provider: "PAYSTACK",
        authorizationUrl: initialized.authorizationUrl,
        reference: initialized.reference,
      }, { status: 202 });
    } catch (error) {
      await prisma.$transaction(async tx => {
        await tx.paystackPayment.updateMany({ where: { id: payment.id, status: "PENDING" }, data: { status: "FAILED", resultDescription: error instanceof Error ? error.message.slice(0, 500) : "Paystack initialization failed.", callbackReceivedAt: new Date() } });
        await tx.onlineOrder.updateMany({
          where: { id: order.id, organizationId: actor.organizationId, branchId: actor.branchId, paymentReference: reference, paymentStatus: "PENDING" },
          data: { paymentStatus: "FAILED", paymentReference: null },
        });
      });
      throw error;
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("MPESA_CONFIG_ENCRYPTION_KEY")) {
      return NextResponse.json({ error: "Payment credential encryption is not available on this deployment." }, { status: 503 });
    }
    if (error instanceof Error && error.message.includes("Paystack")) {
      return NextResponse.json({ error: error.message }, { status: 502 });
    }
    return failure(error);
  }
}
