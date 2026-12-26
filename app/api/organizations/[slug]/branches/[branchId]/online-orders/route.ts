import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { OnlineOrderStatus, PaymentMethod, Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function originAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; } catch { return false; }
}
function failure(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: "Unable to process online orders." }, { status: 500 });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  const rawPage = request.nextUrl.searchParams.get("page") ?? "1";
  const page = /^\d{1,6}$/.test(rawPage) ? Number(rawPage) : 0;
  const search = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  const rawStatus = request.nextUrl.searchParams.get("status") ?? "ALL";
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return NextResponse.json({ error: "Page must be a positive whole number." }, { status: 400 });
  if (rawStatus !== "ALL" && !Object.values(OnlineOrderStatus).includes(rawStatus as OnlineOrderStatus)) return NextResponse.json({ error: "Choose a valid order status." }, { status: 400 });
  const pageSize = 50;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "online_orders.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const where: Prisma.OnlineOrderWhereInput = {
      organizationId: actor.organizationId, branchId: actor.branchId,
      ...(rawStatus !== "ALL" ? { status: rawStatus as OnlineOrderStatus } : {}),
      ...(search ? { OR: [
        { customerName: { contains: search, mode: "insensitive" } },
        { customerPhone: { contains: search } },
        { customerEmail: { contains: search, mode: "insensitive" } },
        { id: { contains: search, mode: "insensitive" } },
      ] } : {}),
    };
    const [orders, total, statusGroups] = await Promise.all([
      prisma.onlineOrder.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { lines: { orderBy: { createdAt: "asc" }, select: { id: true, productName: true, sku: true, quantity: true, unitPrice: true, lineTotal: true } }, refunds: { orderBy: { createdAt: "desc" }, select: { id: true, amount: true, providerReference: true, reason: true, createdAt: true } }, mpesaPayments: { orderBy: { createdAt: "desc" }, take: 3, select: { id: true, status: true, phoneNumber: true, amount: true, mpesaReceiptNumber: true, createdAt: true } }, paystackPayments: { orderBy: { createdAt: "desc" }, take: 3, select: { id: true, status: true, amount: true, currencyCode: true, reference: true, createdAt: true } } },
      }),
      prisma.onlineOrder.count({ where }),
      prisma.onlineOrder.groupBy({ by: ["status"], where: { organizationId: actor.organizationId, branchId: actor.branchId }, _count: { _all: true } }),
    ]);
    const counts = { NEW: 0, CONFIRMED: 0, READY: 0, FULFILLED: 0, CANCELLED: 0 };
    for (const group of statusGroups) counts[group.status] = group._count._all;
    return NextResponse.json({ page, pageSize, total, hasMore: page * pageSize < total, counts, orders: orders.map(order => ({
      id: order.id, reference: order.id.slice(-8).toUpperCase(), customerName: order.customerName,
      customerPhone: order.customerPhone, customerEmail: order.customerEmail,
      fulfillmentType: order.fulfillmentType, deliveryAddress: order.deliveryAddress,
      customerNote: order.customerNote, status: order.status, subtotal: order.subtotal.toString(),
      total: order.total.toString(), paymentStatus: order.paymentStatus, paymentReference: order.paymentReference, paymentMethod: order.paymentMethod, createdAt: order.createdAt.toISOString(), updatedAt: order.updatedAt.toISOString(),
      refunds: order.refunds.map(refund => ({ id: refund.id, amount: refund.amount.toString(), providerReference: refund.providerReference, reason: refund.reason, createdAt: refund.createdAt.toISOString() })),
      mpesaPayments: order.mpesaPayments.map(payment => ({ id: payment.id, status: payment.status, phoneNumber: payment.phoneNumber, amount: payment.amount.toString(), mpesaReceiptNumber: payment.mpesaReceiptNumber, createdAt: payment.createdAt.toISOString() })),
      paystackPayments: order.paystackPayments.map(payment => ({ id: payment.id, status: payment.status, amount: payment.amount.toString(), currencyCode: payment.currencyCode, reference: payment.reference, createdAt: payment.createdAt.toISOString() })),
      lines: order.lines.map(line => ({ ...line, quantity: line.quantity.toString(), unitPrice: line.unitPrice.toString(), lineTotal: line.lineTotal.toString() })),
    })) });
  } catch (error) { return failure(error); }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid update is required." }, { status: 400 }); }
  const status = body && typeof body === "object" ? (body as Record<string, unknown>).status : null;
  if (typeof status !== "string" || !Object.values(OnlineOrderStatus).includes(status as OnlineOrderStatus)) {
    return NextResponse.json({ error: "Choose a valid order status." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "online_orders.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const orderId = request.nextUrl.searchParams.get("orderId");
    if (!orderId) return NextResponse.json({ error: "Order reference is required." }, { status: 400 });
    const current = await prisma.onlineOrder.findFirst({ where: { id: orderId, organizationId: actor.organizationId, branchId: actor.branchId }, select: { id: true, status: true, paymentStatus: true, total: true } });
    if (!current) return NextResponse.json({ error: "Order not found." }, { status: 404 });
    const allowed: Record<OnlineOrderStatus, OnlineOrderStatus[]> = {
      NEW: ["CONFIRMED", "CANCELLED"],
      CONFIRMED: ["READY", "CANCELLED"],
      READY: ["FULFILLED", "CANCELLED"],
      FULFILLED: [],
      CANCELLED: [],
    };
    if (status !== current.status && !allowed[current.status].includes(status as OnlineOrderStatus)) {
      return NextResponse.json({ error: "That status change is not allowed for this order." }, { status: 409 });
    }
    const paymentStatus = body && typeof body === "object" ? (body as Record<string, unknown>).paymentStatus : null;
    const paymentReference = body && typeof body === "object" && typeof (body as Record<string, unknown>).paymentReference === "string"
      ? ((body as Record<string, unknown>).paymentReference as string).trim().slice(0, 120) : "";
    const paymentMethod = body && typeof body === "object" ? (body as Record<string, unknown>).paymentMethod : null;
    if (paymentStatus !== null && paymentStatus !== undefined &&
        (paymentStatus !== "PAID_VERIFIED" || !paymentReference || !Object.values(PaymentMethod).includes(paymentMethod as PaymentMethod))) {
      return NextResponse.json({ error: "A verified payment must include its transaction reference and payment method." }, { status: 400 });
    }
    if (paymentStatus === "PAID_VERIFIED" && current.status === "CANCELLED") {
      return NextResponse.json({ error: "Cancelled orders cannot be marked as paid." }, { status: 409 });
    }
    if (paymentStatus === "PAID_VERIFIED" && current.paymentStatus !== "PENDING" && current.paymentStatus !== "FAILED") {
      return NextResponse.json({ error: "Only an unpaid order can be marked as paid." }, { status: 409 });
    }
    const updated = await prisma.$transaction(async tx => {
      if (paymentStatus === "PAID_VERIFIED") {
        await tx.onlineOrder.updateMany({
          where: { id: current.id, organizationId: actor.organizationId, branchId: actor.branchId },
          data: { paymentStatus: "PAID_VERIFIED", paymentReference, paymentMethod: paymentMethod as PaymentMethod, paymentVerifiedAt: new Date() },
        });
        const [cashAccount, salesAccount] = await Promise.all([
          tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "1000" } }, create: { organizationId: actor.organizationId, code: "1000", name: "Cash at bank", type: "ASSET" }, update: {} }),
          tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "4000" } }, create: { organizationId: actor.organizationId, code: "4000", name: "Sales revenue", type: "INCOME" }, update: {} }),
        ]);
        const paymentDate = new Date();
        const journalReference = `ONLINE-${current.id}`;
        await tx.journalEntry.create({ data: {
          organizationId: actor.organizationId, branchId: actor.branchId, reference: journalReference,
          description: `Online order payment ${current.id.slice(-8).toUpperCase()}`, entryDate: new Date(paymentDate.toISOString().slice(0,10)+"T00:00:00.000Z"), createdById: actor.userId,
          lines: { create: [
            { accountId: cashAccount.id, debit: current.total, credit: new Prisma.Decimal(0) },
            { accountId: salesAccount.id, debit: new Prisma.Decimal(0), credit: current.total },
          ] },
        } });
        await tx.financeEntry.create({ data: {
          organizationId: actor.organizationId, branchId: actor.branchId, type: "INCOME", category: "Online sales",
          description: `Verified online order payment ${current.id.slice(-8).toUpperCase()}`, amount: current.total,
          paymentMethod: paymentMethod as PaymentMethod, reference: paymentReference,
          entryDate: new Date(paymentDate.toISOString().slice(0,10)+"T00:00:00.000Z"), createdById: actor.userId,
        } });
        await tx.auditEvent.create({ data: {
          organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
          action: "online_order.payment_manually_verified", entityType: "OnlineOrder", entityId: current.id,
          metadata: { paymentReference, paymentMethod: paymentMethod as PaymentMethod, journalReference: `ONLINE-${current.id}` },
        } });
      }
      if (status === "CONFIRMED" && current.status === "NEW") {
        const lines = await tx.onlineOrderLine.findMany({
          where: { orderId: current.id, organizationId: actor.organizationId },
          select: { productId: true, quantity: true, productName: true },
        });
        for (const line of lines) {
          const product = await tx.product.findFirst({
            where: { id: line.productId, organizationId: actor.organizationId },
            select: { trackInventory: true },
          });
          if (!product || !product.trackInventory) continue;
          const todayUtc = new Date();
          todayUtc.setUTCHours(0, 0, 0, 0);
          const lotBalance = await tx.inventoryLot.aggregate({
            where: {
              organizationId: actor.organizationId, branchId: actor.branchId, productId: line.productId,
              remainingQuantity: { gt: 0 }, OR: [{ expiryDate: null }, { expiryDate: { gte: todayUtc } }],
            },
            _sum: { remainingQuantity: true },
          });
          const active = await tx.onlineStockReservation.aggregate({
            where: { organizationId: actor.organizationId, branchId: actor.branchId, productId: line.productId, status: "ACTIVE",
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
            _sum: { quantity: true },
          });
          const reserved = active._sum.quantity ?? new Prisma.Decimal(0);
          const availableLots = (lotBalance._sum.remainingQuantity ?? new Prisma.Decimal(0)).minus(reserved);
          if (availableLots.lt(line.quantity)) throw new Error("ONLINE_ORDER_STOCK_UNAVAILABLE");
          await tx.onlineStockReservation.create({ data: {
            organizationId: actor.organizationId, orderId: current.id, branchId: actor.branchId,
            productId: line.productId, quantity: line.quantity,
            expiresAt: (paymentStatus === "PAID_VERIFIED" || current.paymentStatus === "PAID_VERIFIED") ? null : new Date(Date.now() + 30 * 60 * 1000),
          } });
        }
      }
      if (status === "CANCELLED") {
        await tx.onlineStockReservation.updateMany({
          where: { orderId: current.id, organizationId: actor.organizationId, status: "ACTIVE" },
          data: { status: "RELEASED", releasedAt: new Date() },
        });
      }
      if (status === "FULFILLED") {
        const reservations = await tx.onlineStockReservation.findMany({
          where: { orderId: current.id, organizationId: actor.organizationId, status: "ACTIVE" },
        });
        for (const reservation of reservations) {
          const changed = await tx.inventoryBalance.updateMany({
            where: { branchId: actor.branchId, productId: reservation.productId, quantity: { gte: reservation.quantity } },
            data: { quantity: { decrement: reservation.quantity } },
          });
          if (changed.count !== 1) throw new Error("ONLINE_ORDER_STOCK_UNAVAILABLE");
          const movement = await tx.inventoryMovement.create({ data: {
            organizationId: actor.organizationId, branchId: actor.branchId, productId: reservation.productId,
            actorUserId: actor.userId, type: "SALE", quantity: reservation.quantity.neg(),
            referenceType: "ONLINE_ORDER", referenceId: current.id,
            idempotencyKey: "online-order:" + current.id + ":" + reservation.productId,
            note: "Online order fulfilment",
          }, select: { id: true } });
          const todayUtc = new Date();
          todayUtc.setUTCHours(0, 0, 0, 0);
          const lots = await tx.inventoryLot.findMany({
            where: {
              organizationId: actor.organizationId, branchId: actor.branchId, productId: reservation.productId,
              remainingQuantity: { gt: 0 },
              OR: [{ expiryDate: null }, { expiryDate: { gte: todayUtc } }],
            },
            orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }, { id: "asc" }],
            select: { id: true, remainingQuantity: true },
          });
          let outstanding = reservation.quantity;
          const allocations: { lotId: string; quantity: Prisma.Decimal }[] = [];
          for (const lot of lots) {
            if (!outstanding.isPositive()) break;
            const take = Prisma.Decimal.min(outstanding, lot.remainingQuantity);
            const reserved = await tx.inventoryLot.updateMany({
              where: { id: lot.id, remainingQuantity: { gte: take } },
              data: { remainingQuantity: { decrement: take } },
            });
            if (reserved.count !== 1) throw new Error("ONLINE_ORDER_STOCK_UNAVAILABLE");
            allocations.push({ lotId: lot.id, quantity: take });
            outstanding = outstanding.minus(take);
          }
          if (outstanding.isPositive()) throw new Error("ONLINE_ORDER_STOCK_UNAVAILABLE");
          await tx.inventoryLotAllocation.createMany({
            data: allocations.map(allocation => ({ lotId: allocation.lotId, quantity: allocation.quantity, inventoryMovementId: movement.id })),
          });
          await tx.onlineStockReservation.update({ where: { id: reservation.id }, data: { status: "CONSUMED", consumedAt: new Date() } });
        }
      }
      const result = await tx.onlineOrder.updateMany({
        where: { id: current.id, organizationId: actor.organizationId, branchId: actor.branchId, status: current.status },
        data: { status: status as OnlineOrderStatus },
      });
      if (result.count !== 1) throw new Error("ORDER_STATUS_CONFLICT");
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: "online_order.status_changed", entityType: "OnlineOrder", entityId: current.id,
        metadata: { from: current.status, to: status },
      } });
      return tx.onlineOrder.findUniqueOrThrow({ where: { id: current.id }, select: { id: true, status: true, updatedAt: true } });
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ order: { id: updated.id, status: updated.status, updatedAt: updated.updatedAt.toISOString() } });
  } catch (error) {
    if (error instanceof Error && error.message === "ONLINE_ORDER_STOCK_UNAVAILABLE") return NextResponse.json({ error: "There is not enough available stock to reserve or fulfil this order." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Inventory changed during this operation. Refresh the order and try again." }, { status: 409 });
    if (error instanceof Error && error.message === "ORDER_STATUS_CONFLICT") return NextResponse.json({ error: "This order was updated by another staff member. Refresh and try again." }, { status: 409 });
    return failure(error);
  }
}
