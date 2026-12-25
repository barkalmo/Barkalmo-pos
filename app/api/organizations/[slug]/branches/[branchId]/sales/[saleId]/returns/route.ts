import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PaymentMethod, Prisma, SaleStatus } from "@/generated/prisma/client";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
const REFUND_METHODS = new Set<PaymentMethod>(["CASH", "CARD", "MOBILE_MONEY", "BANK_TRANSFER"]);

function failure(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
    return NextResponse.json({ error: "Sale quantities or stock changed concurrently. Refresh and retry." }, { status: 409 });
  }
  return NextResponse.json({ error: "Unable to process this sale return." }, { status: 500 });
}

function serialize(record: {
  id: string; reference: string; reason: string; refundMethod: PaymentMethod;
  refundReference: string | null; total: Prisma.Decimal; createdAt: Date;
}) {
  return { ...record, total: record.total.toString(), createdAt: record.createdAt.toISOString() };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string; saleId: string }> },
) {
  const { slug, branchId, saleId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const sale = await prisma.sale.findFirst({
      where: { id: saleId, branchId: actor.branchId },
      select: { id: true, receiptNo: true, status: true, returns: { orderBy: { createdAt: "desc" }, select: {
        id: true, reference: true, reason: true, refundMethod: true, refundReference: true, total: true, createdAt: true,
        lines: { select: { saleLineId: true, quantity: true, refundAmount: true, saleLine: { select: { product: { select: { name: true, sku: true } } } } } },
      } } },
    });
    if (!sale) return NextResponse.json({ error: "Sale not found." }, { status: 404 });
    return NextResponse.json({ sale: { id: sale.id, receiptNo: sale.receiptNo, status: sale.status }, returns: sale.returns.map(record => ({
      ...serialize(record), lines: record.lines.map(line => ({ saleLineId: line.saleLineId, productName: line.saleLine.product.name, sku: line.saleLine.product.sku, quantity: line.quantity.toString(), refundAmount: line.refundAmount.toString() })),
    })) });
  } catch (error) { return failure(error); }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string; saleId: string }> },
) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, saleId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid return request is required." }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "A valid return request is required." }, { status: 400 });
  const input = body as Record<string, unknown>;
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const idempotencyKey = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const refundReference = typeof input.refundReference === "string" ? input.refundReference.trim() : "";
  const refundMethod = input.refundMethod;
  const rawLines = input.lines;
  if (reason.length < 3 || reason.length > 500 || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey) ||
      !REFUND_METHODS.has(refundMethod as PaymentMethod) || refundReference.length > 120 || (refundMethod !== "CASH" && !refundReference) ||
      !Array.isArray(rawLines) || rawLines.length < 1 || rawLines.length > 100) {
    return NextResponse.json({ error: "Enter a reason, refund method, request key and at least one valid return line." }, { status: 400 });
  }
  const quantities = new Map<string, Prisma.Decimal>();
  for (const raw of rawLines) {
    if (!raw || typeof raw !== "object") return NextResponse.json({ error: "A return line is invalid." }, { status: 400 });
    const line = raw as Record<string, unknown>;
    if (typeof line.saleLineId !== "string" || typeof line.quantity !== "string" || !/^\d{1,12}(?:\.\d{1,3})?$/.test(line.quantity)) {
      return NextResponse.json({ error: "Each return line needs a sale line and positive quantity." }, { status: 400 });
    }
    const quantity = new Prisma.Decimal(line.quantity);
    if (!quantity.isPositive()) return NextResponse.json({ error: "Return quantities must be greater than zero." }, { status: 400 });
    if (quantities.has(line.saleLineId)) return NextResponse.json({ error: "Each sale line may appear only once." }, { status: 400 });
    quantities.set(line.saleLineId, quantity);
  }

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "sales.refund")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const existing = await prisma.saleReturn.findUnique({
      where: { organizationId_idempotencyKey: { organizationId: actor.organizationId, idempotencyKey } },
      select: { id: true, saleId: true, reference: true, reason: true, refundMethod: true, refundReference: true, total: true, createdAt: true },
    });
    if (existing) {
      if (existing.saleId !== saleId) return NextResponse.json({ error: "This request key was already used for another receipt." }, { status: 409 });
      return NextResponse.json({ saleReturn: serialize(existing), replayed: true });
    }

    const result = await prisma.$transaction(async tx => {
      const replay = await tx.saleReturn.findUnique({
        where: { organizationId_idempotencyKey: { organizationId: actor.organizationId, idempotencyKey } },
        select: { id: true, saleId: true, reference: true, reason: true, refundMethod: true, refundReference: true, total: true, createdAt: true },
      });
      if (replay) {
        if (replay.saleId !== saleId) throw new Error("IDEMPOTENCY_KEY_REUSED");
        return { record: replay, replayed: true };
      }

      const sale = await tx.sale.findFirst({
        where: { id: saleId, branchId: actor.branchId },
        include: {
          lines: {
            include: {
              product: { select: { id: true, name: true, trackInventory: true, quantityScale: true } },
              lotAllocations: {
                include: {
                  lot: { select: { id: true, remainingQuantity: true, lotCode: true } },
                },
              },
            },
          },
        },
      });
      if (!sale) throw new Error("SALE_NOT_FOUND");
      if (sale.status !== "COMPLETED" && sale.status !== "PARTIALLY_REFUNDED") throw new Error("SALE_NOT_RETURNABLE");

      const saleLineById = new Map(sale.lines.map(line => [line.id, line]));
      const requested = [...quantities.entries()].map(([saleLineId, quantity]) => {
        const line = saleLineById.get(saleLineId);
        if (!line) throw new Error("RETURN_LINE_NOT_IN_SALE");
        if (quantity.decimalPlaces() > line.product.quantityScale) throw new Error("RETURN_QUANTITY_PRECISION");
        return { line, quantity };
      });

      const previousLines = await tx.saleReturnLine.findMany({
        where: { saleReturn: { saleId: sale.id } },
        select: { saleLineId: true, quantity: true },
      });
      const previouslyReturned = new Map<string, Prisma.Decimal>();
      for (const previous of previousLines) previouslyReturned.set(previous.saleLineId, (previouslyReturned.get(previous.saleLineId) ?? new Prisma.Decimal(0)).plus(previous.quantity));
      for (const item of requested) {
        const remaining = item.line.quantity.minus(previouslyReturned.get(item.line.id) ?? new Prisma.Decimal(0));
        if (item.quantity.greaterThan(remaining)) throw new Error("RETURN_QUANTITY_EXCEEDS_REMAINING");
      }

      const previousRefunds = await tx.saleReturn.aggregate({ where: { saleId: sale.id }, _sum: { total: true } });
      const alreadyRefunded = previousRefunds._sum.total ?? new Prisma.Decimal(0);
      const remainingRefund = sale.grandTotal.minus(alreadyRefunded);
      if (!remainingRefund.isPositive()) throw new Error("SALE_ALREADY_REFUNDED");

      const allLinesFullyReturned = sale.lines.every(line => {
        const oldQty = previouslyReturned.get(line.id) ?? new Prisma.Decimal(0);
        const newQty = quantities.get(line.id) ?? new Prisma.Decimal(0);
        return oldQty.plus(newQty).equals(line.quantity);
      });
      const ratio = sale.subtotal.isPositive() ? sale.grandTotal.div(sale.subtotal) : new Prisma.Decimal(0);
      const grossShares = requested.map(item => item.line.lineTotal.mul(item.quantity).div(item.line.quantity).mul(ratio));
      const grossTotal = grossShares.reduce((sum, amount) => sum.plus(amount), new Prisma.Decimal(0));
      const lineRefunds: Prisma.Decimal[] = [];
      let allocatedRefund = new Prisma.Decimal(0);
      for (let index = 0; index < requested.length; index += 1) {
        let amount: Prisma.Decimal;
        if (allLinesFullyReturned && index === requested.length - 1) {
          amount = remainingRefund.minus(allocatedRefund);
        } else if (allLinesFullyReturned && grossTotal.isPositive()) {
          amount = grossShares[index].div(grossTotal).mul(remainingRefund).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        } else {
          amount = grossShares[index].toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        }
        lineRefunds.push(amount);
        allocatedRefund = allocatedRefund.plus(amount);
      }
      if (allocatedRefund.greaterThan(remainingRefund)) {
        const excess = allocatedRefund.minus(remainingRefund);
        lineRefunds[lineRefunds.length - 1] = lineRefunds[lineRefunds.length - 1].minus(excess);
        allocatedRefund = remainingRefund;
      }
      const calculated = allocatedRefund;
      if (!calculated.isPositive() || lineRefunds.some(amount => amount.isNegative())) throw new Error("REFUND_AMOUNT_INVALID");

      const returnId = randomUUID().replace(/-/g, "");
      const reference = "RET-" + returnId.slice(-10).toUpperCase();
      const record = await tx.saleReturn.create({
        data: {
          id: returnId, organizationId: actor.organizationId, branchId: actor.branchId, saleId: sale.id,
          reference, idempotencyKey, reason, refundMethod: refundMethod as PaymentMethod,
          refundReference: refundReference || null, total: calculated, processedById: actor.userId,
          lines: { create: requested.map((item, index) => ({
            saleLineId: item.line.id, quantity: item.quantity,
            refundAmount: lineRefunds[index],
          })) },
        },
        select: { id: true, reference: true, reason: true, refundMethod: true, refundReference: true, total: true, createdAt: true },
      });

      let loyaltyAdjustmentCount = 0;
      if (sale.customerId && sale.grandTotal.isPositive()) {
        const originalLoyaltyEntries = await tx.loyaltyTransaction.findMany({
          where: { saleId: sale.id, type: { in: ["EARN", "REDEEM"] } },
          select: { id: true, type: true, points: true },
        });
        const cumulativeRefund = alreadyRefunded.plus(calculated);
        for (const original of originalLoyaltyEntries) {
          const originalPoints = Math.abs(original.points);
          const previousTarget = new Prisma.Decimal(originalPoints).mul(alreadyRefunded).div(sale.grandTotal)
            .toDecimalPlaces(0, Prisma.Decimal.ROUND_FLOOR).toNumber();
          const nextTarget = cumulativeRefund.greaterThanOrEqualTo(sale.grandTotal)
            ? originalPoints
            : new Prisma.Decimal(originalPoints).mul(cumulativeRefund).div(sale.grandTotal)
              .toDecimalPlaces(0, Prisma.Decimal.ROUND_FLOOR).toNumber();
          const adjustment = nextTarget - previousTarget;
          if (adjustment <= 0) continue;
          await tx.loyaltyTransaction.create({
            data: {
              organizationId: actor.organizationId, customerId: sale.customerId, saleId: sale.id,
              type: "ADJUSTMENT", points: original.type === "EARN" ? -adjustment : adjustment,
              note: "Return " + reference + " reversal of " + original.type + " points",
              idempotencyKey: "SALE_RETURN:" + record.id + ":" + original.id,
            },
          });
          loyaltyAdjustmentCount += 1;
        }
      }

      for (const item of requested) {
        if (!item.line.product.trackInventory) continue;
        await tx.inventoryBalance.upsert({
          where: { branchId_productId: { branchId: actor.branchId, productId: item.line.productId } },
          create: { branchId: actor.branchId, productId: item.line.productId, quantity: item.quantity },
          update: { quantity: { increment: item.quantity } },
        });
        const movement = await tx.inventoryMovement.create({
          data: {
            organizationId: actor.organizationId, branchId: actor.branchId, productId: item.line.productId,
            actorUserId: actor.userId, type: "RETURN", quantity: item.quantity,
            referenceType: "SALE_RETURN", referenceId: record.id,
            idempotencyKey: "sale-return:" + record.id + ":" + item.line.productId,
            note: "Customer return for receipt " + sale.receiptNo,
          }, select: { id: true },
        });
        const returnLine = await tx.saleReturnLine.findUniqueOrThrow({
          where: { returnId_saleLineId: { returnId: record.id, saleLineId: item.line.id } },
          select: { id: true },
        });
        const previousLotReturns = await tx.saleReturnLotAllocation.findMany({
          where: { returnLine: { saleLineId: item.line.id } },
          select: { lotId: true, quantity: true },
        });
        const returnedByLot = new Map<string, Prisma.Decimal>();
        for (const previous of previousLotReturns) returnedByLot.set(previous.lotId, (returnedByLot.get(previous.lotId) ?? new Prisma.Decimal(0)).plus(previous.quantity));
        let outstanding = item.quantity;
        const lotAllocations: { lotId: string; quantity: Prisma.Decimal }[] = [];
        for (const original of item.line.lotAllocations) {
          if (!outstanding.isPositive()) break;
          const alreadyReturned = returnedByLot.get(original.lot.id) ?? new Prisma.Decimal(0);
          const availableFromLot = original.quantity.minus(alreadyReturned);
          if (!availableFromLot.isPositive()) continue;
          const putBack = Prisma.Decimal.min(outstanding, availableFromLot);
          await tx.inventoryLot.update({ where: { id: original.lot.id }, data: { remainingQuantity: { increment: putBack } } });
          lotAllocations.push({ lotId: original.lot.id, quantity: putBack });
          outstanding = outstanding.minus(putBack);
        }
        if (outstanding.isPositive()) {
          const lot = await tx.inventoryLot.create({
            data: {
              organizationId: actor.organizationId, branchId: actor.branchId, productId: item.line.productId,
              lotCode: "RET-" + record.id.slice(-12).toUpperCase(), sourceLotCode: "UNTRACED_RETURN",
              receivedQuantity: outstanding, remainingQuantity: outstanding,
            }, select: { id: true },
          });
          lotAllocations.push({ lotId: lot.id, quantity: outstanding });
          outstanding = new Prisma.Decimal(0);
        }
        await tx.saleReturnLotAllocation.createMany({ data: lotAllocations.map(allocation => ({ returnLineId: returnLine.id, lotId: allocation.lotId, quantity: allocation.quantity })) });
        await tx.inventoryLotAllocation.createMany({ data: lotAllocations.map(allocation => ({ lotId: allocation.lotId, quantity: allocation.quantity, inventoryMovementId: movement.id })) });
      }

      const allPreviousAndCurrent = await tx.saleReturnLine.findMany({
        where: { saleReturn: { saleId: sale.id } }, select: { saleLineId: true, quantity: true },
      });
      const returnedTotals = new Map<string, Prisma.Decimal>();
      for (const line of allPreviousAndCurrent) returnedTotals.set(line.saleLineId, (returnedTotals.get(line.saleLineId) ?? new Prisma.Decimal(0)).plus(line.quantity));
      const fullyReturned = sale.lines.every(line => (returnedTotals.get(line.id) ?? new Prisma.Decimal(0)).greaterThanOrEqualTo(line.quantity));
      await tx.sale.update({ where: { id: sale.id }, data: { status: fullyReturned ? SaleStatus.REFUNDED : SaleStatus.PARTIALLY_REFUNDED } });
      if (refundMethod === "CASH") {
        const shift = await tx.cashierShift.findFirst({
          where: { organizationId: actor.organizationId, branchId: actor.branchId, cashierUserId: actor.userId, status: "OPEN" },
          select: { id: true },
        });
        if (!shift) throw new Error("CASHIER_SHIFT_REQUIRED_FOR_REFUND");
        await tx.cashMovement.create({
          data: { shiftId: shift.id, actorUserId: actor.userId, type: "PAID_OUT", amount: calculated, reason: "Customer refund " + reference },
        });
      }

      const [cashAccount, salesAccount] = await Promise.all([
        tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "1000" } }, create: { organizationId: actor.organizationId, code: "1000", name: "Cash at bank", type: "ASSET" }, update: {} }),
        tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "4000" } }, create: { organizationId: actor.organizationId, code: "4000", name: "Sales revenue", type: "INCOME" }, update: {} }),
      ]);
      const refundDate = new Date(record.createdAt.toISOString().slice(0,10)+"T00:00:00.000Z");
      await tx.journalEntry.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, reference: `RETURN-${record.id}`,
        description: `Sales return ${record.reference}`, entryDate: refundDate, createdById: actor.userId,
        lines: { create: [
          { accountId: salesAccount.id, debit: calculated, credit: new Prisma.Decimal(0) },
          { accountId: cashAccount.id, debit: new Prisma.Decimal(0), credit: calculated },
        ] },
      } });
      await tx.financeEntry.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, type: "EXPENSE", category: "Sales returns",
        description: `Refund for receipt ${sale.receiptNo}`, amount: calculated, paymentMethod: refundMethod as PaymentMethod,
        reference: refundReference || reference, entryDate: refundDate, createdById: actor.userId,
      } });

      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
          action: "sale.return.processed", entityType: "SaleReturn", entityId: record.id,
          metadata: { saleId: sale.id, receiptNo: sale.receiptNo, reference, refundMethod: refundMethod as PaymentMethod, refundAmount: calculated.toString(), lineCount: requested.length, fullyReturned, loyaltyAdjustmentCount, journalReference: `RETURN-${record.id}` },
        },
      });
      return { record, replayed: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json({ saleReturn: serialize(result.record), replayed: result.replayed }, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    if (error instanceof Error) {
      const errors: Record<string, [string, number]> = {
        SALE_NOT_FOUND: ["Sale not found.", 404],
        SALE_NOT_RETURNABLE: ["Only completed or partially refunded sales can be returned.", 409],
        RETURN_LINE_NOT_IN_SALE: ["A selected item does not belong to this receipt.", 400],
        RETURN_QUANTITY_PRECISION: ["A return quantity has unsupported decimal precision.", 400],
        RETURN_QUANTITY_EXCEEDS_REMAINING: ["A return quantity exceeds the quantity still eligible for return.", 409],
        SALE_ALREADY_REFUNDED: ["This receipt has already been fully refunded.", 409],
        CASHIER_SHIFT_REQUIRED_FOR_REFUND: ["Open your cashier shift before issuing a cash refund.", 409],
        IDEMPOTENCY_KEY_REUSED: ["This request key was already used for another receipt.", 409],
        REFUND_AMOUNT_INVALID: ["The calculated refund amount is invalid.", 409],
      };
      const mapped = errors[error.message];
      if (mapped) return NextResponse.json({ error: mapped[0] }, { status: mapped[1] });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.saleReturn.findUnique({
        where: { organizationId_idempotencyKey: { organizationId: (await requireOrganizationBranchContext(slug, branchId)).organizationId, idempotencyKey } },
        select: { id: true, saleId: true, reference: true, reason: true, refundMethod: true, refundReference: true, total: true, createdAt: true },
      }).catch(() => null);
      if (existing && existing.saleId === saleId) return NextResponse.json({ saleReturn: serialize(existing), replayed: true });
    }
    return failure(error);
  }
}
