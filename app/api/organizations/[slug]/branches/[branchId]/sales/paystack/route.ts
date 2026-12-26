import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, PromotionDiscountType } from "@/generated/prisma/client";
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
  const promotionCode = typeof input.promotionCode === "string" ? input.promotionCode.trim().toUpperCase() : "";
  const redeemPoints = input.redeemPoints === undefined ? 0 : input.redeemPoints;
  if (
    (!emailInput.includes("@") || emailInput.startsWith("@") || emailInput.endsWith("@") || !emailInput.includes(".")) ||
    emailInput.length > 254 ||
    (input.customerId !== undefined && input.customerId !== null && typeof input.customerId !== "string") ||
    (input.promotionCode !== undefined && typeof input.promotionCode !== "string") ||
    promotionCode.length > 40 ||
    !Number.isInteger(redeemPoints) || Number(redeemPoints) < 0 || Number(redeemPoints) > 10000000 ||
    !Array.isArray(lines) || lines.length < 1 || lines.length > 100
  ) {
    return NextResponse.json({ error: "Enter a valid customer email, promotion, loyalty amount and cart." }, { status: 400 });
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
      let promotion: { id: string; code: string | null; name: string; discountType: PromotionDiscountType; discountValue: Prisma.Decimal; minimumSubtotal: Prisma.Decimal; maximumDiscount: Prisma.Decimal | null; usageLimit: number | null; products: { id: string }[] } | null = null;
      let promotionDiscount = new Prisma.Decimal(0);
      if (promotionCode) {
        promotion = await tx.promotion.findFirst({
          where: { organizationId: actor.organizationId, code: promotionCode, active: true, startsAt: { lte: new Date() }, OR: [{ endsAt: null }, { endsAt: { gte: new Date() } }] },
          select: { id: true, code: true, name: true, discountType: true, discountValue: true, minimumSubtotal: true, maximumDiscount: true, usageLimit: true, products: { select: { id: true } } },
        });
        if (!promotion) throw new Error("PROMOTION_NOT_AVAILABLE");
        const eligibleIds = promotion.products.map(item => item.id);
        const eligibleSubtotal = eligibleIds.length ? saleLines.filter(line => eligibleIds.includes(line.productId)).reduce((sum, line) => sum.plus(line.lineTotal), new Prisma.Decimal(0)) : subtotal;
        if (!eligibleSubtotal.isPositive()) throw new Error("PROMOTION_NO_ELIGIBLE_ITEMS");
        if (eligibleSubtotal.lessThan(promotion.minimumSubtotal)) throw new Error("PROMOTION_MINIMUM_NOT_MET");
        if (promotion.usageLimit !== null) {
          const used = await tx.promotionRedemption.count({ where: { organizationId: actor.organizationId, promotionId: promotion.id } });
          if (used >= promotion.usageLimit) throw new Error("PROMOTION_USAGE_LIMIT_REACHED");
        }
        promotionDiscount = promotion.discountType === "PERCENTAGE"
          ? eligibleSubtotal.mul(promotion.discountValue).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
          : promotion.discountValue.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        if (promotion.maximumDiscount && promotionDiscount.greaterThan(promotion.maximumDiscount)) promotionDiscount = promotion.maximumDiscount;
        if (promotionDiscount.greaterThan(eligibleSubtotal)) promotionDiscount = eligibleSubtotal;
        if (!promotionDiscount.isPositive() || promotionDiscount.greaterThanOrEqualTo(subtotal)) throw new Error("PROMOTION_DISCOUNT_EXCEEDS_SALE");
      }
      const afterPromotion = subtotal.minus(promotionDiscount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      let loyaltyDiscount = new Prisma.Decimal(0);
      const program = customer ? await tx.loyaltyProgram.findUnique({ where: { organizationId: actor.organizationId }, select: { enabled: true, earnPointsPerCurrency: true, redemptionValuePerPoint: true, minimumRedemptionPoints: true } }) : null;
      if (Number(redeemPoints) > 0) {
        if (!customer || !program?.enabled) throw new Error("LOYALTY_REDEMPTION_UNAVAILABLE");
        if (Number(redeemPoints) < program.minimumRedemptionPoints) throw new Error("LOYALTY_MINIMUM_NOT_MET");
        const balance = await tx.loyaltyTransaction.aggregate({ where: { organizationId: actor.organizationId, customerId: customer.id }, _sum: { points: true } });
        if ((balance._sum.points ?? 0) < Number(redeemPoints)) throw new Error("INSUFFICIENT_LOYALTY_POINTS");
        loyaltyDiscount = new Prisma.Decimal(Number(redeemPoints)).mul(program.redemptionValuePerPoint).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        if (!loyaltyDiscount.isPositive() || loyaltyDiscount.greaterThanOrEqualTo(afterPromotion)) throw new Error("LOYALTY_DISCOUNT_EXCEEDS_SALE");
      }
      const grandTotal = afterPromotion.minus(loyaltyDiscount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      if (!grandTotal.isPositive()) throw new Error("SALE_TOTAL_MUST_BE_POSITIVE");
      const draft = await tx.sale.create({
        data: {
          branchId: actor.branchId,
          cashierShiftId: shift.id,
          receiptNo,
          status: "DRAFT",
          subtotal,
          taxTotal: new Prisma.Decimal(0),
          grandTotal,
          loyaltyDiscount,
          loyaltyPointsRedeemed: Number(redeemPoints),
          promotionDiscount,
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
      if (promotion) {
        await tx.promotionRedemption.create({ data: { organizationId: actor.organizationId, promotionId: promotion.id, saleId: draft.id, customerId: customer?.id ?? null, discountAmount: promotionDiscount } });
      }
      if (customer && Number(redeemPoints) > 0) {
        await tx.loyaltyTransaction.create({ data: {
          organizationId: actor.organizationId, customerId: customer.id, saleId: draft.id,
          type: "REDEEM", points: -Number(redeemPoints),
          note: "Reserved " + Number(redeemPoints) + " loyalty points for pending Paystack checkout.",
          idempotencyKey: "SALE:" + draft.id + ":REDEEM",
        } });
      }
      await tx.paystackPayment.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          saleId: draft.id,
          onlineOrderId: null,
          initiatedById: actor.userId,
          reference,
          amount: draft.grandTotal,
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
          metadata: { receiptNo: draft.receiptNo, amount: draft.grandTotal.toString(), currencyCode: organization.currencyCode, reference, promotionDiscount: promotionDiscount.toString(), loyaltyDiscount: loyaltyDiscount.toString(), loyaltyPointsRedeemed: Number(redeemPoints) },
        },
      });
      return draft;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    try {
      const initialized = await initializePaystackTransaction({
        secretKey: decryptMpesaSecret(configuration.secretKeyCiphertext),
        environment: configuration.environment as "TEST" | "LIVE",
        email,
        amountSubunits: sale.grandTotal.mul(100).toNumber(),
        currencyCode: organization.currencyCode,
        reference,
        callbackUrl: (() => { const url = new URL("/api/payments/paystack/return", request.nextUrl.origin); url.searchParams.set("returnTo", `/organizations/${encodeURIComponent(slug)}/branches/${encodeURIComponent(branchId)}/checkout`); return url.toString(); })(),
        metadata: {
          paymentType: "POS_SALE",
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          saleId: sale.id,
          promotionCode: promotionCode || null,
          loyaltyPointsRedeemed: Number(redeemPoints),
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
        await tx.promotionRedemption.deleteMany({ where: { saleId: sale.id } });
        const redemption = await tx.loyaltyTransaction.findFirst({ where: { saleId: sale.id, type: "REDEEM" } });
        if (redemption) await tx.loyaltyTransaction.create({ data: { organizationId: actor.organizationId, customerId: redemption.customerId, saleId: sale.id, type: "EARN", points: Math.abs(redemption.points), note: "Restored loyalty points after Paystack checkout initialization failed.", idempotencyKey: "SALE:" + sale.id + ":REDEEM-REVERSAL" } });
        await tx.promotionRedemption.deleteMany({ where: { saleId: sale.id } });
        const redemption = await tx.loyaltyTransaction.findFirst({ where: { saleId: sale.id, type: "REDEEM" } });
        if (redemption) await tx.loyaltyTransaction.create({ data: { organizationId: actor.organizationId, customerId: redemption.customerId, saleId: sale.id, type: "EARN", points: Math.abs(redemption.points), note: "Restored loyalty points after Paystack checkout initialization failed.", idempotencyKey: "SALE:" + sale.id + ":REDEEM-REVERSAL" } });
      });
      if (error instanceof Error && error.message.includes("MPESA_CONFIG_ENCRYPTION_KEY")) {
        return NextResponse.json({ error: "Payment credential encryption is not available on this deployment." }, { status: 503 });
      }
      return NextResponse.json({ error: "Paystack checkout could not be initialized." }, { status: 502 });
    }
  } catch (error) {
    if (error instanceof Error && ["PROMOTION_NOT_AVAILABLE","PROMOTION_NO_ELIGIBLE_ITEMS","PROMOTION_MINIMUM_NOT_MET","PROMOTION_USAGE_LIMIT_REACHED","PROMOTION_DISCOUNT_EXCEEDS_SALE","LOYALTY_REDEMPTION_UNAVAILABLE","LOYALTY_MINIMUM_NOT_MET","INSUFFICIENT_LOYALTY_POINTS","LOYALTY_DISCOUNT_EXCEEDS_SALE","SALE_TOTAL_MUST_BE_POSITIVE"].includes(error.message)) {
      const messages: Record<string,string> = { PROMOTION_NOT_AVAILABLE: "Promotion is not active or valid.", PROMOTION_NO_ELIGIBLE_ITEMS: "No cart items qualify for this promotion.", PROMOTION_MINIMUM_NOT_MET: "Promotion minimum subtotal has not been reached.", PROMOTION_USAGE_LIMIT_REACHED: "Promotion usage limit has been reached.", PROMOTION_DISCOUNT_EXCEEDS_SALE: "Promotion discount is not valid for this sale.", LOYALTY_REDEMPTION_UNAVAILABLE: "Loyalty redemption requires an active customer and loyalty programme.", LOYALTY_MINIMUM_NOT_MET: "Redeemed points are below the programme minimum.", INSUFFICIENT_LOYALTY_POINTS: "Customer does not have enough loyalty points.", LOYALTY_DISCOUNT_EXCEEDS_SALE: "Loyalty discount must be less than the remaining sale total.", SALE_TOTAL_MUST_BE_POSITIVE: "The payable total must be greater than zero." };
      return NextResponse.json({ error: messages[error.message] }, { status: 400 });
    }
    if (error instanceof Error && error.message.startsWith("Quantity precision")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return errorResponse(error);
  }
}
