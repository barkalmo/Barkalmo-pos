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

const CURRENCIES = ["KES", "NGN", "GHS", "ZAR", "USD"];

function errorResponse(error: unknown) {
  if (error instanceof OrganizationContextError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
    return NextResponse.json({ error: "Stock or checkout data changed. Refresh and retry." }, { status: 409 });
  }
  return NextResponse.json({ error: "Unable to initialize POS Paystack checkout." }, { status: 500 });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  const { slug, branchId } = await params;
  const reference = request.nextUrl.searchParams.get("reference")?.trim() || "";
  if (!/^[A-Za-z0-9-]{12,120}$/.test(reference)) {
    return NextResponse.json({ error: "A valid payment reference is required." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.read")) {
      return NextResponse.json({ error: "Permission denied." }, { status: 403 });
    }
    const payment = await prisma.paystackPayment.findFirst({
      where: { reference, organizationId: actor.organizationId, branchId: actor.branchId, saleId: { not: null } },
      select: {
        status: true,
        resultDescription: true,
        sale: { select: { id: true, receiptNo: true, status: true } },
      },
    });
    if (!payment) return NextResponse.json({ error: "POS payment reference not found." }, { status: 404 });
    return NextResponse.json({
      status: payment.status,
      resultDescription: payment.resultDescription,
      sale: payment.sale,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to check POS payment status." }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }

  const { slug, branchId } = await params;
  let input: Record<string, unknown>;
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Checkout details are required." }, { status: 400 });
    input = body as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 });
  }

  const emailInput = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const customerId = typeof input.customerId === "string" && input.customerId.trim() ? input.customerId.trim() : null;
  const lines = input.lines;
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput) ||
    emailInput.length > 254 ||
    (input.customerId !== undefined && input.customerId !== null && typeof input.customerId !== "string") ||
    !Array.isArray(lines) || lines.length < 1 || lines.length > 100 ||
    input.promotionCode || Number(input.redeemPoints || 0) > 0
  ) {
    return NextResponse.json({ error: "Enter a valid customer email and cart. POS Paystack checkout does not accept promotion or loyalty discounts in this flow yet." }, { status: 400 });
  }

  const quantities = new Map<string, Prisma.Decimal>();
  for (const item of lines) {
    if (!item || typeof item !== "object") return NextResponse.json({ error: "Invalid cart line." }, { status: 400 });
    const line = item as Record<string, unknown>;
    if (typeof line.productId !== "string" || typeof line.quantity !== "string" || !/^\d{1,12}(?:\.\d{1,3})?$/.test(line.quantity)) {
      return NextResponse.json({ error: "Each cart line needs a valid product and quantity." }, { status: 400 });
    }
    const quantity = new Prisma.Decimal(line.quantity);
    if (!quantity.isPositive()) return NextResponse.json({ error: "Cart quantities must be greater than zero." }, { status: 400 });
    quantities.set(line.productId, (quantities.get(line.productId) ?? new Prisma.Decimal(0)).plus(quantity));
  }
  if (quantities.size !== lines.length) return NextResponse.json({ error: "Duplicate product lines are not allowed." }, { status: 400 });

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.create")) {
      return NextResponse.json({ error: "Permission denied." }, { status: 403 });
    }

    const [platformProvider, configuration, organization, customer, shift, products] = await Promise.all([
      prisma.platformPaymentProvider.findUnique({ where: { provider: "PAYSTACK" } }),
      prisma.paystackConfiguration.findUnique({ where: { organizationId: actor.organizationId } }),
      prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { currencyCode: true } }),
      customerId ? prisma.customer.findFirst({
        where: { id: customerId, organizationId: actor.organizationId, status: "ACTIVE" },
        select: { id: true, email: true },
      }) : Promise.resolve(null),
      prisma.cashierShift.findFirst({
        where: { organizationId: actor.organizationId, branchId: actor.branchId, cashierUserId: actor.userId, status: "OPEN" },
        select: { id: true },
      }),
      prisma.product.findMany({
        where: { organizationId: actor.organizationId, id: { in: [...quantities.keys()] }, status: "ACTIVE" },
        select: { id: true, name: true, unitPrice: true, quantityScale: true, trackInventory: true },
      }),
    ]);

    if (platformProvider?.enabled === false) return NextResponse.json({ error: "Paystack is unavailable at platform level." }, { status: 409 });
    if (!configuration?.enabled) return NextResponse.json({ error: "Paystack is not enabled for this organisation." }, { status: 409 });
    if (!organization || !CURRENCIES.includes(organization.currencyCode)) return NextResponse.json({ error: "The organisation currency is not supported by Paystack." }, { status: 400 });
    if (customerId && !customer) return NextResponse.json({ error: "Customer is not active or does not belong to this organisation." }, { status: 404 });
    if (!shift) return NextResponse.json({ error: "Open your cashier shift before starting a POS checkout." }, { status: 409 });
    if (products.length !== quantities.size) return NextResponse.json({ error: "One or more products are unavailable." }, { status: 404 });
    const email = emailInput || customer?.email || "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: "A valid customer email is required for Paystack." }, { status: 400 });

    const byId = new Map(products.map(product => [product.id, product]));
    const saleLines = [...quantities.entries()].map(([productId, quantity]) => {
      const product = byId.get(productId)!;
      if (quantity.decimalPlaces() > product.quantityScale) throw new Error("Quantity precision for " + product.name + " exceeds its configured unit precision.");
      return {
        productId,
        quantity,
        unitPrice: product.unitPrice,
        lineTotal: quantity.mul(product.unitPrice).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
        product,
      };
    });
    const subtotal = saleLines.reduce((sum, line) => sum.plus(line.lineTotal), new Prisma.Decimal(0)).toDecimalPlaces(2);
    if (!subtotal.isPositive()) return NextResponse.json({ error: "Sale total must be greater than zero." }, { status: 400 });
    const amountSubunits = subtotal.mul(100).toNumber();
    if (!Number.isSafeInteger(amountSubunits) || amountSubunits <= 0) return NextResponse.json({ error: "Sale amount cannot be represented in Paystack subunits." }, { status: 400 });

    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    for (const line of saleLines) {
      if (!line.product.trackInventory) continue;
      const [stock, reservations, lotStock] = await Promise.all([
        prisma.inventoryBalance.findFirst({
          where: { branchId: actor.branchId, productId: line.productId },
          select: { quantity: true },
        }),
        prisma.onlineStockReservation.aggregate({
          where: {
            organizationId: actor.organizationId,
            branchId: actor.branchId,
            productId: line.productId,
            status: "ACTIVE",
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
          _sum: { quantity: true },
        }),
        prisma.inventoryLot.aggregate({
          where: {
            organizationId: actor.organizationId,
            branchId: actor.branchId,
            productId: line.productId,
            remainingQuantity: { gt: 0 },
            OR: [{ expiryDate: null }, { expiryDate: { gte: todayUtc } }],
          },
          _sum: { remainingQuantity: true },
        }),
      ]);
      const required = line.quantity.plus(reservations._sum.quantity ?? new Prisma.Decimal(0));
      if (!stock || stock.quantity.lessThan(required)) {
        return NextResponse.json({ error: "Insufficient unreserved stock for " + line.product.name + "." }, { status: 409 });
      }
      if ((lotStock._sum.remainingQuantity ?? new Prisma.Decimal(0)).lessThan(line.quantity)) {
        return NextResponse.json({ error: "Traceable, unexpired lot stock is insufficient for " + line.product.name + "." }, { status: 409 });
      }
    }

    const reference = "BKPOS" + randomUUID().replace(/-/g, "");
    const receiptNo = "POS-" + Date.now() + "-" + randomUUID();
    const sale = await prisma.$transaction(async tx => {
      const draft = await tx.sale.create({
        data: {
          branchId: actor.branchId,
          cashierShiftId: shift.id,
          receiptNo,
          status: "DRAFT",
          subtotal,
          taxTotal: new Prisma.Decimal(0),
          grandTotal: subtotal,
          customerId: customer?.id ?? null,
          lines: { create: saleLines.map(line => ({
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            lineTotal: line.lineTotal,
          })) },
        },
        select: { id: true, receiptNo: true, grandTotal: true },
      });
      await tx.paystackPayment.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          saleId: draft.id,
          onlineOrderId: null,
          initiatedById: actor.userId,
          reference,
          amount: subtotal,
          currencyCode: organization.currencyCode,
          status: "PENDING",
        },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          actorUserId: actor.userId,
          action: "sale.paystack_payment_initiated",
          entityType: "Sale",
          entityId: draft.id,
          metadata: { receiptNo: draft.receiptNo, amount: subtotal.toString(), currencyCode: organization.currencyCode, reference },
        },
      });
      return draft;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    try {
      const initialized = await initializePaystackTransaction({
        secretKey: decryptMpesaSecret(configuration.secretKeyCiphertext),
        environment: configuration.environment as "TEST" | "LIVE",
        email,
        amountSubunits,
        currencyCode: organization.currencyCode,
        reference,
        callbackUrl: (() => { const url = new URL("/api/payments/paystack/return", request.nextUrl.origin); url.searchParams.set("returnTo", `/organizations/${encodeURIComponent(slug)}/branches/${encodeURIComponent(branchId)}/checkout`); return url.toString(); })(),
        metadata: {
          paymentType: "POS_SALE",
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          saleId: sale.id,
        },
      });
      return NextResponse.json({
        provider: "PAYSTACK",
        saleId: sale.id,
        receiptNo: sale.receiptNo,
        authorizationUrl: initialized.authorizationUrl,
        reference: initialized.reference,
      }, { status: 202 });
    } catch (error) {
      await prisma.$transaction(async tx => {
        await tx.paystackPayment.updateMany({
          where: { reference, status: "PENDING" },
          data: { status: "FAILED", resultDescription: "Paystack checkout initialization failed.", callbackReceivedAt: new Date() },
        });
        await tx.sale.updateMany({ where: { id: sale.id, branchId: actor.branchId, status: "DRAFT" }, data: { status: "VOIDED" } });
      });
      if (error instanceof Error && error.message.includes("MPESA_CONFIG_ENCRYPTION_KEY")) {
        return NextResponse.json({ error: "Payment credential encryption is not available on this deployment." }, { status: 503 });
      }
      return NextResponse.json({ error: "Paystack checkout could not be initialized." }, { status: 502 });
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Quantity precision")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return errorResponse(error);
  }
}
