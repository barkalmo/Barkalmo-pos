import { NextRequest, NextResponse } from "next/server";
import { PaymentMethod, Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const METHODS = new Set(Object.values(PaymentMethod));

function originIsAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; } catch { return false; }
}
function errorResponse(error: unknown, fallback: string) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return NextResponse.json({ error: "Receipt number already exists. Refresh the checkout and retry." }, { status: 409 });
    if (error.code === "P2034") return NextResponse.json({ error: "Stock or loyalty balances changed during checkout. Refresh and retry." }, { status: 409 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const sales = await prisma.sale.findMany({
      where: { branchId: actor.branchId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true, receiptNo: true, status: true, subtotal: true, taxTotal: true, grandTotal: true,
        loyaltyDiscount: true, loyaltyPointsRedeemed: true, createdAt: true,
        customer: { select: { customerCode: true, displayName: true } },
        lines: { select: { quantity: true, unitPrice: true, lineTotal: true, product: { select: { name: true, sku: true } } } },
        payments: { select: { method: true, amount: true, reference: true } },
      },
    });
    return NextResponse.json({ sales: sales.map((sale) => ({
      ...sale, subtotal: sale.subtotal.toString(), taxTotal: sale.taxTotal.toString(),
      grandTotal: sale.grandTotal.toString(), loyaltyDiscount: sale.loyaltyDiscount.toString(),
      createdAt: sale.createdAt.toISOString(),
      lines: sale.lines.map((line) => ({ ...line, quantity: line.quantity.toString(), unitPrice: line.unitPrice.toString(), lineTotal: line.lineTotal.toString() })),
      payments: sale.payments.map((payment) => ({ ...payment, amount: payment.amount.toString() })),
    })) });
  } catch (error) { return errorResponse(error, "Unable to load sales history"); }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  if (!originIsAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Checkout details are required" }, { status: 400 });
  const payload = body as Record<string, unknown>;
  const receiptNo = typeof payload.receiptNo === "string" ? payload.receiptNo.trim() : "";
  const paymentMethod = payload.paymentMethod;
  const paymentReference = typeof payload.paymentReference === "string" ? payload.paymentReference.trim() : "";
  const customerId = typeof payload.customerId === "string" && payload.customerId.trim() ? payload.customerId.trim() : null;
  const redeemPoints = payload.redeemPoints === undefined ? 0 : payload.redeemPoints;
  const lines = payload.lines;
  if (!/^POS-[A-Za-z0-9-]{12,80}$/.test(receiptNo) || !METHODS.has(paymentMethod as PaymentMethod) || paymentMethod === "CREDIT" ||
      paymentReference.length > 120 ||
      (payload.customerId !== undefined && payload.customerId !== null && typeof payload.customerId !== "string") ||
      !Number.isInteger(redeemPoints) || Number(redeemPoints) < 0 || Number(redeemPoints) > 10000000 ||
      !Array.isArray(lines) || lines.length < 1 || lines.length > 100) {
    return NextResponse.json({ error: "Receipt number, payment method, customer or cart lines are invalid." }, { status: 400 });
  }
  const quantities = new Map<string, Prisma.Decimal>();
  for (const item of lines) {
    if (!item || typeof item !== "object") return NextResponse.json({ error: "Invalid cart line." }, { status: 400 });
    const line = item as Record<string, unknown>;
    if (typeof line.productId !== "string" || typeof line.quantity !== "string" || !/^\d{1,12}(?:\.\d{1,3})?$/.test(line.quantity)) {
      return NextResponse.json({ error: "Each cart line needs a valid product and positive quantity." }, { status: 400 });
    }
    const quantity = new Prisma.Decimal(line.quantity);
    if (!quantity.isPositive()) return NextResponse.json({ error: "Cart quantities must be greater than zero." }, { status: 400 });
    quantities.set(line.productId, (quantities.get(line.productId) ?? new Prisma.Decimal(0)).plus(quantity));
  }
  if (quantities.size !== lines.length) return NextResponse.json({ error: "Duplicate product lines are not allowed." }, { status: 400 });

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.create")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const sale = await prisma.$transaction(async (tx) => {
      const products = await tx.product.findMany({
        where: { organizationId: actor.organizationId, id: { in: [...quantities.keys()] }, status: "ACTIVE" },
        select: { id: true, name: true, sku: true, unitPrice: true, quantityScale: true, trackInventory: true },
      });
      if (products.length !== quantities.size) throw new Error("One or more products are unavailable in this organization.");
      const byId = new Map(products.map((product) => [product.id, product]));
      const saleLines = [...quantities.entries()].map(([productId, quantity]) => {
        const product = byId.get(productId)!;
        if (quantity.decimalPlaces() > product.quantityScale) throw new Error(`Quantity precision for ${product.name} exceeds its configured unit precision.`);
        return { productId, quantity, unitPrice: product.unitPrice, lineTotal: quantity.mul(product.unitPrice).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP), product };
      });
      const subtotal = saleLines.reduce((sum, line) => sum.plus(line.lineTotal), new Prisma.Decimal(0)).toDecimalPlaces(2);
      if (!subtotal.isPositive()) throw new Error("Sale total must be greater than zero.");

      const customer = customerId ? await tx.customer.findFirst({
        where: { id: customerId, organizationId: actor.organizationId, status: "ACTIVE" },
        select: { id: true, customerCode: true, displayName: true },
      }) : null;
      if (customerId && !customer) throw new Error("CUSTOMER_NOT_FOUND");
      const program = customer ? await tx.loyaltyProgram.findUnique({
        where: { organizationId: actor.organizationId },
        select: { enabled: true, earnPointsPerCurrency: true, redemptionValuePerPoint: true, minimumRedemptionPoints: true },
      }) : null;

      const pointsRedeemed = Number(redeemPoints);
      let loyaltyDiscount = new Prisma.Decimal(0);
      if (pointsRedeemed > 0) {
        if (!customer || !program?.enabled) throw new Error("LOYALTY_REDEMPTION_UNAVAILABLE");
        if (pointsRedeemed < program.minimumRedemptionPoints) throw new Error("LOYALTY_MINIMUM_NOT_MET");
        const balance = await tx.loyaltyTransaction.aggregate({
          where: { organizationId: actor.organizationId, customerId: customer.id },
          _sum: { points: true },
        });
        if ((balance._sum.points ?? 0) < pointsRedeemed) throw new Error("INSUFFICIENT_LOYALTY_POINTS");
        loyaltyDiscount = new Prisma.Decimal(pointsRedeemed).mul(program.redemptionValuePerPoint).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        if (!loyaltyDiscount.isPositive() || loyaltyDiscount.greaterThanOrEqualTo(subtotal)) throw new Error("LOYALTY_DISCOUNT_EXCEEDS_SALE");
      }
      const grandTotal = subtotal.minus(loyaltyDiscount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

      const created = await tx.sale.create({
        data: {
          branchId: actor.branchId, receiptNo, status: "COMPLETED", customerId,
          subtotal, taxTotal: new Prisma.Decimal(0), grandTotal, loyaltyDiscount, loyaltyPointsRedeemed: pointsRedeemed,
          lines: { create: saleLines.map((line) => ({ productId: line.productId, quantity: line.quantity, unitPrice: line.unitPrice, lineTotal: line.lineTotal })) },
          payments: { create: { method: paymentMethod as PaymentMethod, amount: grandTotal, reference: paymentReference || null } },
        },
        select: { id: true, receiptNo: true, subtotal: true, taxTotal: true, grandTotal: true, loyaltyDiscount: true, loyaltyPointsRedeemed: true, createdAt: true },
      });

      for (const line of saleLines) {
        if (!line.product.trackInventory) continue;
        const changed = await tx.inventoryBalance.updateMany({
          where: { branchId: actor.branchId, productId: line.productId, quantity: { gte: line.quantity } },
          data: { quantity: { decrement: line.quantity } },
        });
        if (changed.count !== 1) throw new Error(`Insufficient branch stock for ${line.product.name}. No sale was completed.`);
        await tx.inventoryMovement.create({
          data: {
            organizationId: actor.organizationId, branchId: actor.branchId, productId: line.productId,
            actorUserId: actor.userId, type: "SALE", quantity: line.quantity.negated(),
            referenceType: "SALE", referenceId: created.id,
            idempotencyKey: `SALE:${created.id}:${line.productId}`, note: `Receipt ${receiptNo}`,
          },
        });
      }

      if (customer && pointsRedeemed > 0) {
        await tx.loyaltyTransaction.create({
          data: {
            organizationId: actor.organizationId, customerId: customer.id, saleId: created.id,
            type: "REDEEM", points: -pointsRedeemed,
            note: `Redeemed ${pointsRedeemed} points for KES ${loyaltyDiscount.toFixed(2)}`,
            idempotencyKey: `SALE:${created.id}:REDEEM`,
          },
        });
      }
      const pointsEarned = customer && program?.enabled
        ? grandTotal.mul(program.earnPointsPerCurrency).toDecimalPlaces(0, Prisma.Decimal.ROUND_FLOOR).toNumber()
        : 0;
      if (customer && pointsEarned > 0) {
        await tx.loyaltyTransaction.create({
          data: {
            organizationId: actor.organizationId, customerId: customer.id, saleId: created.id,
            type: "EARN", points: pointsEarned, note: `Earned on receipt ${receiptNo}`,
            idempotencyKey: `SALE:${created.id}:EARN`,
          },
        });
      }

      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
          action: "sale.completed", entityType: "Sale", entityId: created.id,
          metadata: {
            receiptNo, lineCount: saleLines.length, grandTotal: grandTotal.toString(), paymentMethod: paymentMethod as PaymentMethod,
            customerId, loyaltyDiscount: loyaltyDiscount.toString(), pointsRedeemed, pointsEarned,
          },
        },
      });
      return {
        ...created,
        lines: saleLines.map((line) => ({
          productId: line.productId, name: line.product.name, sku: line.product.sku,
          quantity: line.quantity.toString(), unitPrice: line.unitPrice.toString(), lineTotal: line.lineTotal.toString(),
        })),
        payment: { method: paymentMethod, amount: grandTotal.toString(), reference: paymentReference || null },
        customer, loyalty: { pointsRedeemed, discount: loyaltyDiscount.toString(), pointsEarned },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json({ sale: {
      ...sale, subtotal: sale.subtotal.toString(), taxTotal: sale.taxTotal.toString(),
      grandTotal: sale.grandTotal.toString(), loyaltyDiscount: sale.loyaltyDiscount.toString(),
      createdAt: sale.createdAt.toISOString(),
    } }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "CUSTOMER_NOT_FOUND") return NextResponse.json({ error: "Customer is not active or does not belong to this organization." }, { status: 404 });
    const loyaltyErrors: Record<string, string> = {
      LOYALTY_REDEMPTION_UNAVAILABLE: "Loyalty redemption is not enabled for this customer or organization.",
      LOYALTY_MINIMUM_NOT_MET: "The requested redemption is below the program minimum.",
      INSUFFICIENT_LOYALTY_POINTS: "The customer does not have enough points.",
      LOYALTY_DISCOUNT_EXCEEDS_SALE: "The points discount must be less than the sale subtotal.",
    };
    if (error instanceof Error && loyaltyErrors[error.message]) return NextResponse.json({ error: loyaltyErrors[error.message] }, { status: 409 });
    if (error instanceof Error && (error.message.includes("Insufficient") || error.message.includes("unavailable") ||
      error.message.includes("precision") || error.message.includes("greater than zero"))) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return errorResponse(error, "Checkout failed. No sale was committed.");
  }
}
