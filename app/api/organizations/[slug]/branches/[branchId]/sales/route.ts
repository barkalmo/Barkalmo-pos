import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { PaymentMethod, Prisma, PromotionDiscountType, SaleStatus } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";
import { matchesOfflineCashDraft } from "@/lib/offline/reconcile";

export const runtime = "nodejs";
const METHODS = new Set(Object.values(PaymentMethod));


function errorResponse(error: unknown, fallback: string) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return NextResponse.json({ error: "Receipt number already exists. Refresh the checkout and retry." }, { status: 409 });
    if (error.code === "P2034") return NextResponse.json({ error: "Stock or loyalty balances changed during checkout. Refresh and retry." }, { status: 409 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  const { slug, branchId } = await params;
  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");
  const search = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  const rawStatus = request.nextUrl.searchParams.get("status") ?? "ALL";
  const rawPage = request.nextUrl.searchParams.get("page") ?? "1";
  const page = /^\d{1,6}$/.test(rawPage) ? Number(rawPage) : 0;
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return NextResponse.json({ error: "Page must be a positive whole number." }, { status: 400 });
  }
  const pageSize = 50;
  if (rawStatus !== "ALL" && !Object.values(SaleStatus).includes(rawStatus as SaleStatus)) {
    return NextResponse.json({ error: "Choose a valid sale status." }, { status: 400 });
  }
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if ((from && !datePattern.test(from)) || (to && !datePattern.test(to))) {
    return NextResponse.json({ error: "Date filters must use YYYY-MM-DD." }, { status: 400 });
  }
  const fromDate = from ? new Date(`${from}T00:00:00.000Z`) : null;
  const toDate = to ? new Date(`${to}T00:00:00.000Z`) : null;
  if ((fromDate && Number.isNaN(fromDate.getTime())) || (toDate && Number.isNaN(toDate.getTime())) ||
      (fromDate && fromDate.toISOString().slice(0, 10) !== from) ||
      (toDate && toDate.toISOString().slice(0, 10) !== to) ||
      (fromDate && toDate && fromDate > toDate)) {
    return NextResponse.json({ error: "Enter a valid date range with the start date on or before the end date." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const where: Prisma.SaleWhereInput = {
      branchId: actor.branchId,
      ...(rawStatus !== "ALL" ? { status: rawStatus as SaleStatus } : {}),
      ...(search ? { OR: [
        { receiptNo: { contains: search, mode: "insensitive" } },
        { customer: { is: { displayName: { contains: search, mode: "insensitive" } } } },
        { customer: { is: { customerCode: { contains: search, mode: "insensitive" } } } },
        { lines: { some: { product: { is: { name: { contains: search, mode: "insensitive" } } } } } },
        { lines: { some: { product: { is: { sku: { contains: search, mode: "insensitive" } } } } } },
        { payments: { some: { reference: { contains: search, mode: "insensitive" } } } },
      ] } : {}),
      ...(fromDate || toDate ? {
        createdAt: {
          ...(fromDate ? { gte: fromDate } : {}),
          ...(toDate ? { lt: new Date(toDate.getTime() + 24 * 60 * 60 * 1000) } : {}),
        },
      } : {}),
    };
    const financialWhere: Prisma.SaleWhereInput = {
      ...where,
      status: rawStatus === "ALL"
        ? { in: [SaleStatus.COMPLETED, SaleStatus.PARTIALLY_REFUNDED, SaleStatus.REFUNDED] }
        : rawStatus === "VOIDED" || rawStatus === "DRAFT" ? { in: [] } : rawStatus as SaleStatus,
    };
    const [sales, total, amountSummary, itemSummary, refundSummary, returnedItemSummary] = await Promise.all([
      prisma.sale.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, receiptNo: true, status: true, subtotal: true, taxTotal: true, grandTotal: true,
        loyaltyDiscount: true, loyaltyPointsRedeemed: true, promotionDiscount: true, createdAt: true,
        customer: { select: { customerCode: true, displayName: true } },
        lines: { select: {
          id: true, quantity: true, unitPrice: true, lineTotal: true, product: { select: { name: true, sku: true } },
          lotAllocations: { select: { quantity: true, lot: { select: { lotCode: true, expiryDate: true } } } },
        } },
        payments: { select: { method: true, amount: true, reference: true } },
      },
      }),
      prisma.sale.count({ where }),
      prisma.sale.aggregate({ where: financialWhere, _sum: { grandTotal: true } }),
      prisma.saleLine.aggregate({ where: { sale: financialWhere }, _sum: { quantity: true } }),
      prisma.saleReturn.aggregate({ where: { sale: financialWhere }, _sum: { total: true } }),
      prisma.saleReturnLine.aggregate({ where: { saleReturn: { sale: financialWhere } }, _sum: { quantity: true } }),
    ]);
    return NextResponse.json({ sales: sales.map((sale) => ({
      ...sale, subtotal: sale.subtotal.toString(), taxTotal: sale.taxTotal.toString(),
      grandTotal: sale.grandTotal.toString(), loyaltyDiscount: sale.loyaltyDiscount.toString(), promotionDiscount: sale.promotionDiscount.toString(),
      createdAt: sale.createdAt.toISOString(),
      lines: sale.lines.map((line) => ({
        ...line, quantity: line.quantity.toString(), unitPrice: line.unitPrice.toString(), lineTotal: line.lineTotal.toString(),
        lotAllocations: line.lotAllocations.map(allocation => ({
          quantity: allocation.quantity.toString(), lotCode: allocation.lot.lotCode,
          expiryDate: allocation.lot.expiryDate?.toISOString() ?? null,
        })),
      })),
      payments: sale.payments.map((payment) => ({ ...payment, amount: payment.amount.toString() })),
    })), page, pageSize, total, hasMore: page * pageSize < total, summary: {
      amount: (amountSummary._sum.grandTotal ?? new Prisma.Decimal(0)).minus(refundSummary._sum.total ?? new Prisma.Decimal(0)).toString(),
      items: (itemSummary._sum.quantity ?? new Prisma.Decimal(0)).minus(returnedItemSummary._sum.quantity ?? new Prisma.Decimal(0)).toString(),
    } });
  } catch (error) { return errorResponse(error, "Unable to load sales history"); }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Checkout details are required" }, { status: 400 });
  const payload = body as Record<string, unknown>;
  const receiptNo = typeof payload.receiptNo === "string" && payload.receiptNo.trim() ? payload.receiptNo.trim() : `POS-${Date.now()}-${randomUUID()}`;
  const paymentMethod = payload.paymentMethod;
  const paymentReference = typeof payload.paymentReference === "string" ? payload.paymentReference.trim() : "";
  const customerId = typeof payload.customerId === "string" && payload.customerId.trim() ? payload.customerId.trim() : null;
  const redeemPoints = payload.redeemPoints === undefined ? 0 : payload.redeemPoints;
  const promotionCode = typeof payload.promotionCode === "string" ? payload.promotionCode.trim().toUpperCase() : "";
  const offlineOperationId = typeof payload.offlineOperationId === "string" ? payload.offlineOperationId : null;
  const lines = payload.lines;
  if (!/^POS-[A-Za-z0-9-]{12,80}$/.test(receiptNo) || !METHODS.has(paymentMethod as PaymentMethod) || paymentMethod === "CREDIT" ||
      paymentReference.length > 120 || promotionCode.length > 40 || (payload.promotionCode !== undefined && typeof payload.promotionCode !== "string") ||
      (payload.customerId !== undefined && payload.customerId !== null && typeof payload.customerId !== "string") ||
      !Number.isInteger(redeemPoints) || Number(redeemPoints) < 0 || Number(redeemPoints) > 10000000 ||
      (payload.offlineOperationId !== undefined && payload.offlineOperationId !== null &&
        (typeof payload.offlineOperationId !== "string" || !/^[A-Za-z0-9_-]{12,100}$/.test(payload.offlineOperationId))) ||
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
      const activeShift = await tx.cashierShift.findFirst({
        where: { organizationId: actor.organizationId, branchId: actor.branchId, cashierUserId: actor.userId, status: "OPEN" },
        select: { id: true },
      });
      if (!activeShift) throw new Error("CASHIER_SHIFT_REQUIRED");
      if (offlineOperationId) {
        if (paymentMethod !== "CASH" || customerId || Number(redeemPoints) !== 0 || promotionCode) throw new Error("OFFLINE_DRAFT_REQUIRES_BASIC_CASH");
        const operation = await tx.offlineOperation.findFirst({
          where: { operationId: offlineOperationId, organizationId: actor.organizationId, branchId: actor.branchId, kind: "SALE_DRAFT", status: { in: ["PENDING", "CONFLICT"] } },
          select: { payload: true },
        });
        if (!operation) throw new Error("OFFLINE_OPERATION_UNAVAILABLE");
        if (!matchesOfflineCashDraft(operation.payload, new Map([...quantities.entries()].map(([productId, quantity]) => [productId, quantity.toString()])))) {
          throw new Error("OFFLINE_DRAFT_CONTENT_MISMATCH");
        }
      }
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

      let promotion: { id: string; code: string | null; name: string; discountType: PromotionDiscountType; discountValue: Prisma.Decimal; minimumSubtotal: Prisma.Decimal; maximumDiscount: Prisma.Decimal | null; usageLimit: number | null; products: { id: string }[] } | null = null;
      let promotionDiscount = new Prisma.Decimal(0);
      if (promotionCode) {
        promotion = await tx.promotion.findFirst({
          where: { organizationId: actor.organizationId, code: promotionCode, active: true, startsAt: { lte: new Date() }, OR: [{ endsAt: null }, { endsAt: { gte: new Date() } }] },
          select: { id: true, code: true, name: true, discountType: true, discountValue: true, minimumSubtotal: true, maximumDiscount: true, usageLimit: true, products: { select: { id: true } } },
        });
        if (!promotion) throw new Error("PROMOTION_NOT_AVAILABLE");
        const eligibleProductIds = promotion.products.map(product => product.id);
        const eligibleSubtotal = eligibleProductIds.length
          ? saleLines.filter(line => eligibleProductIds.includes(line.productId)).reduce((sum, line) => sum.plus(line.lineTotal), new Prisma.Decimal(0))
          : subtotal;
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
      const amountAfterPromotion = subtotal.minus(promotionDiscount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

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
        if (!loyaltyDiscount.isPositive() || loyaltyDiscount.greaterThanOrEqualTo(amountAfterPromotion)) throw new Error("LOYALTY_DISCOUNT_EXCEEDS_SALE");
      }
      const grandTotal = amountAfterPromotion.minus(loyaltyDiscount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

      const created = await tx.sale.create({
        data: {
          branchId: actor.branchId, cashierShiftId: activeShift.id, receiptNo, status: "COMPLETED", customerId,
          subtotal, taxTotal: new Prisma.Decimal(0), grandTotal, loyaltyDiscount, loyaltyPointsRedeemed: pointsRedeemed, promotionDiscount,
          lines: { create: saleLines.map((line) => ({ productId: line.productId, quantity: line.quantity, unitPrice: line.unitPrice, lineTotal: line.lineTotal })) },
          payments: { create: { method: paymentMethod as PaymentMethod, amount: grandTotal, reference: paymentReference || null } },
        },
        select: { id: true, receiptNo: true, subtotal: true, taxTotal: true, grandTotal: true, loyaltyDiscount: true, loyaltyPointsRedeemed: true, promotionDiscount: true, createdAt: true },
      });

      const persistedSaleLines = await tx.saleLine.findMany({
        where: { saleId: created.id }, select: { id: true, productId: true },
      });
      const saleLineByProduct = new Map(persistedSaleLines.map(line => [line.productId, line.id]));
      const todayUtc = new Date();
      todayUtc.setUTCHours(0, 0, 0, 0);
      for (const line of saleLines) {
        if (!line.product.trackInventory) continue;
        const activeReservations = await tx.onlineStockReservation.aggregate({
          where: {
            organizationId: actor.organizationId, branchId: actor.branchId, productId: line.productId,
            status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
          _sum: { quantity: true },
        });
        const reservedQuantity = activeReservations._sum.quantity ?? new Prisma.Decimal(0);
        const requiredBalance = line.quantity.plus(reservedQuantity);
        const changed = await tx.inventoryBalance.updateMany({
          where: { branchId: actor.branchId, productId: line.productId, quantity: { gte: requiredBalance } },
          data: { quantity: { decrement: line.quantity } },
        });
        if (changed.count !== 1) throw new Error(`Insufficient branch stock for ${line.product.name}. No sale was completed.`);

        // Allocate stock by FEFO. Expired lots are excluded; undated legacy stock is used last.
        const lots = await tx.inventoryLot.findMany({
          where: {
            organizationId: actor.organizationId, branchId: actor.branchId, productId: line.productId,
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
          if (reserved.count !== 1) throw new Error("Lot stock changed during checkout. Retry the sale.");
          allocations.push({ lotId: lot.id, quantity: take });
          outstanding = outstanding.minus(take);
        }
        if (outstanding.isPositive()) throw new Error(`Lot traceability stock is insufficient for ${line.product.name}; expired stock cannot be sold. No sale was completed.`);

        const movement = await tx.inventoryMovement.create({
          data: {
            organizationId: actor.organizationId, branchId: actor.branchId, productId: line.productId,
            actorUserId: actor.userId, type: "SALE", quantity: line.quantity.negated(),
            referenceType: "SALE", referenceId: created.id,
            idempotencyKey: `SALE:${created.id}:${line.productId}`, note: `Receipt ${receiptNo}`,
          },
          select: { id: true },
        });
        const saleLineId = saleLineByProduct.get(line.productId);
        if (!saleLineId) throw new Error("Sale line could not be linked to its stock lots.");
        await tx.inventoryLotAllocation.createMany({
          data: allocations.map(allocation => ({
            lotId: allocation.lotId, quantity: allocation.quantity,
            saleLineId, inventoryMovementId: movement.id,
          })),
        });
      }

      if (promotion) {
        await tx.promotionRedemption.create({
          data: {
            organizationId: actor.organizationId, promotionId: promotion.id, saleId: created.id,
            customerId: customerId, discountAmount: promotionDiscount,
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

      const [cashAccount, salesAccount] = await Promise.all([
        tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "1000" } }, create: { organizationId: actor.organizationId, code: "1000", name: "Cash at bank", type: "ASSET" }, update: {} }),
        tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "4000" } }, create: { organizationId: actor.organizationId, code: "4000", name: "Sales revenue", type: "INCOME" }, update: {} }),
      ]);
      const saleDate = new Date(created.createdAt.toISOString().slice(0,10)+"T00:00:00.000Z");
      await tx.journalEntry.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, reference: `SALE-${created.id}`,
        description: `POS sale ${receiptNo}`, entryDate: saleDate, createdById: actor.userId,
        lines: { create: [
          { accountId: cashAccount.id, debit: grandTotal, credit: new Prisma.Decimal(0) },
          { accountId: salesAccount.id, debit: new Prisma.Decimal(0), credit: grandTotal },
        ] },
      } });
      await tx.financeEntry.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, type: "INCOME", category: "Sales",
        description: `POS sale ${receiptNo}`, amount: grandTotal, paymentMethod: paymentMethod as PaymentMethod,
        reference: receiptNo, entryDate: saleDate, createdById: actor.userId,
      } });

      if (offlineOperationId) {
        const reconciled = await tx.offlineOperation.updateMany({
          where: { operationId: offlineOperationId, organizationId: actor.organizationId, branchId: actor.branchId, kind: "SALE_DRAFT", status: { in: ["PENDING", "CONFLICT"] } },
          data: { status: "RECONCILED", processedAt: new Date(), conflictReason: null },
        });
        if (reconciled.count !== 1) throw new Error("OFFLINE_OPERATION_UNAVAILABLE");
        await tx.auditEvent.create({
          data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "offline.operation.reconciled", entityType: "OfflineOperation", entityId: offlineOperationId, metadata: { operationId: offlineOperationId, saleId: created.id, receiptNo } },
        });
      }
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
          action: "sale.completed", entityType: "Sale", entityId: created.id,
          metadata: {
            receiptNo, lineCount: saleLines.length, grandTotal: grandTotal.toString(), paymentMethod: paymentMethod as PaymentMethod,
            customerId, loyaltyDiscount: loyaltyDiscount.toString(), promotionCode: promotion?.code ?? null, promotionDiscount: promotionDiscount.toString(), pointsRedeemed, pointsEarned, journalReference: `SALE-${created.id}`,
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
        customer, promotion: promotion ? { name: promotion.name, code: promotion.code, discount: promotionDiscount.toString() } : null, loyalty: { pointsRedeemed, discount: loyaltyDiscount.toString(), pointsEarned },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json({ sale: {
      ...sale, subtotal: sale.subtotal.toString(), taxTotal: sale.taxTotal.toString(),
      grandTotal: sale.grandTotal.toString(), loyaltyDiscount: sale.loyaltyDiscount.toString(),
      createdAt: sale.createdAt.toISOString(),
    } }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "CASHIER_SHIFT_REQUIRED") return NextResponse.json({ error: "Open your cashier shift in Front Office → Cashout before completing a sale." }, { status: 409 });
    if (error instanceof Error && error.message === "OFFLINE_DRAFT_REQUIRES_BASIC_CASH") return NextResponse.json({ error: "Offline drafts can only be reconciled as basic cash sales without customers, promotions or loyalty adjustments." }, { status: 409 });
    if (error instanceof Error && error.message === "OFFLINE_OPERATION_UNAVAILABLE") return NextResponse.json({ error: "This offline draft has already been reconciled, rejected or is no longer available." }, { status: 409 });
    if (error instanceof Error && error.message === "OFFLINE_DRAFT_CONTENT_MISMATCH") return NextResponse.json({ error: "The cart must match the original draft products and quantities. Current server prices and stock will be used." }, { status: 409 });
    if (error instanceof Error && error.message === "CUSTOMER_NOT_FOUND") return NextResponse.json({ error: "Customer is not active or does not belong to this organization." }, { status: 404 });
    const promotionErrors: Record<string, string> = {
      PROMOTION_NOT_AVAILABLE: "This promotion code is invalid, inactive or outside its valid dates.",
      PROMOTION_NO_ELIGIBLE_ITEMS: "This promotion does not apply to any products in the sale.",
      PROMOTION_MINIMUM_NOT_MET: "The sale does not meet this promotion's minimum subtotal.",
      PROMOTION_USAGE_LIMIT_REACHED: "This promotion has reached its redemption limit.",
      PROMOTION_DISCOUNT_EXCEEDS_SALE: "This promotion would make the sale total zero. Choose a smaller discount.",
    };
    if (error instanceof Error && promotionErrors[error.message]) return NextResponse.json({ error: promotionErrors[error.message] }, { status: 409 });
    const loyaltyErrors: Record<string, string> = {
      LOYALTY_REDEMPTION_UNAVAILABLE: "Loyalty redemption is not enabled for this customer or organization.",
      LOYALTY_MINIMUM_NOT_MET: "The requested redemption is below the program minimum.",
      INSUFFICIENT_LOYALTY_POINTS: "The customer does not have enough points.",
      LOYALTY_DISCOUNT_EXCEEDS_SALE: "The points discount must be less than the sale subtotal.",
    };
    if (error instanceof Error && loyaltyErrors[error.message]) return NextResponse.json({ error: loyaltyErrors[error.message] }, { status: 409 });
    const stockConflict = error instanceof Error && (
      error.message.includes("Insufficient") || error.message.includes("insufficient") ||
      error.message.includes("unavailable") || error.message.includes("Lot stock changed") ||
      error.message.includes("precision") || error.message.includes("greater than zero")
    );
    if (offlineOperationId && stockConflict && error instanceof Error) {
      try {
        const actor = await requireOrganizationBranchContext(slug, branchId);
        if (hasPermission(actor.permissions, "sales.create")) {
          await prisma.$transaction(async tx => {
            const flagged = await tx.offlineOperation.updateMany({
              where: {
                operationId: offlineOperationId, organizationId: actor.organizationId, branchId: actor.branchId,
                kind: "SALE_DRAFT", status: { in: ["PENDING", "CONFLICT"] },
              },
              data: { status: "CONFLICT", conflictReason: error.message.slice(0, 500) },
            });
            if (flagged.count === 1) {
              await tx.auditEvent.create({
                data: {
                  organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
                  action: "offline.operation.stock_conflict", entityType: "OfflineOperation", entityId: offlineOperationId,
                  metadata: { operationId: offlineOperationId, reason: error.message.slice(0, 500) },
                },
              });
            }
          });
        }
      } catch { /* Preserve the original checkout failure if conflict auditing is unavailable. */ }
    }
    if (stockConflict && error instanceof Error) return NextResponse.json({ error: error.message }, { status: 409 });
    return errorResponse(error, "Checkout failed. No sale was committed.");
  }
}
