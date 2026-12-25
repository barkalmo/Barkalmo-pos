import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function failure(error: unknown) {
  if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
  return NextResponse.json({ error: "Unable to process the online-order refund." }, { status: 500 });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; orderId: string }> }) {
  const { slug, branchId, orderId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "online_orders.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const order = await prisma.onlineOrder.findFirst({
      where: { id: orderId, organizationId: actor.organizationId, branchId: actor.branchId },
      select: { id: true, total: true, paymentStatus: true, refunds: { orderBy: { createdAt: "desc" }, select: { id: true, amount: true, providerReference: true, reason: true, createdAt: true } } },
    });
    if (!order) return NextResponse.json({ error: "Order not found." }, { status: 404 });
    const refunded = order.refunds.reduce((sum, refund) => sum.add(refund.amount), new Prisma.Decimal(0));
    return NextResponse.json({
      total: order.total.toString(), refunded: refunded.toString(),
      remaining: order.total.minus(refunded).toString(), paymentStatus: order.paymentStatus,
      refunds: order.refunds.map(refund => ({ id: refund.id, amount: refund.amount.toString(), providerReference: refund.providerReference, reason: refund.reason, createdAt: refund.createdAt.toISOString() })),
    });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; orderId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, orderId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid refund request is required." }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "A valid refund request is required." }, { status: 400 });
  const input = body as Record<string, unknown>;
  const amountText = typeof input.amount === "string" ? input.amount.trim() : "";
  const providerReference = typeof input.providerReference === "string" ? input.providerReference.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const idempotencyKey = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(amountText) || !providerReference || providerReference.length > 120 ||
      reason.length < 3 || reason.length > 500 || !/^[A-Za-z0-9:_-]{12,120}$/.test(idempotencyKey)) {
    return NextResponse.json({ error: "Enter a valid amount, provider refund reference, reason and idempotency key." }, { status: 400 });
  }
  const amount = new Prisma.Decimal(amountText);
  if (!amount.isPositive()) return NextResponse.json({ error: "Refund amount must be greater than zero." }, { status: 400 });

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "online_orders.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const existing = await prisma.onlineOrderRefund.findFirst({
      where: { organizationId: actor.organizationId, idempotencyKey },
      select: { id: true, orderId: true, amount: true, providerReference: true, createdAt: true },
    });
    if (existing) {
      if (existing.orderId !== orderId || !existing.amount.equals(amount) || existing.providerReference !== providerReference) {
        return NextResponse.json({ error: "This idempotency key was already used for a different refund." }, { status: 409 });
      }
      return NextResponse.json({ refund: { id: existing.id, amount: existing.amount.toString(), providerReference: existing.providerReference, createdAt: existing.createdAt.toISOString() }, replayed: true });
    }

    const result = await prisma.$transaction(async tx => {
      const order = await tx.onlineOrder.findFirst({
        where: { id: orderId, organizationId: actor.organizationId, branchId: actor.branchId },
        select: { id: true, total: true, paymentStatus: true, paymentMethod: true },
      });
      if (!order) throw new Error("ONLINE_ORDER_NOT_FOUND");
      if (order.paymentStatus !== "PAID_VERIFIED" && order.paymentStatus !== "PARTIALLY_REFUNDED") throw new Error("ONLINE_ORDER_NOT_REFUNDABLE");
      const prior = await tx.onlineOrderRefund.findMany({
        where: { organizationId: actor.organizationId, orderId: order.id },
        select: { amount: true },
      });
      const refunded = prior.reduce((sum, row) => sum.add(row.amount), new Prisma.Decimal(0));
      const remaining = order.total.minus(refunded);
      if (amount.gt(remaining)) throw new Error("ONLINE_ORDER_REFUND_EXCEEDS_BALANCE");
      const refund = await tx.onlineOrderRefund.create({
        data: {
          organizationId: actor.organizationId, branchId: actor.branchId, orderId: order.id,
          processedById: actor.userId, amount, providerReference, reason, idempotencyKey,
        },
        select: { id: true, amount: true, providerReference: true, createdAt: true },
      });
      const nextStatus = amount.equals(remaining) ? "REFUNDED" : "PARTIALLY_REFUNDED";
      const changed = await tx.onlineOrder.updateMany({
        where: { id: order.id, organizationId: actor.organizationId, branchId: actor.branchId, paymentStatus: order.paymentStatus },
        data: { paymentStatus: nextStatus },
      });
      if (changed.count !== 1) throw new Error("ONLINE_ORDER_REFUND_CONFLICT");
      const [cashAccount, salesAccount] = await Promise.all([
        tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "1000" } }, create: { organizationId: actor.organizationId, code: "1000", name: "Cash at bank", type: "ASSET" }, update: {} }),
        tx.account.upsert({ where: { organizationId_code: { organizationId: actor.organizationId, code: "4000" } }, create: { organizationId: actor.organizationId, code: "4000", name: "Sales revenue", type: "INCOME" }, update: {} }),
      ]);
      const refundDate = new Date(refund.createdAt.toISOString().slice(0,10)+"T00:00:00.000Z");
      await tx.journalEntry.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, reference: `ONLINE-REFUND-${refund.id}`,
        description: `Online order refund ${order.id.slice(-8).toUpperCase()}`, entryDate: refundDate, createdById: actor.userId,
        lines: { create: [
          { accountId: salesAccount.id, debit: amount, credit: new Prisma.Decimal(0) },
          { accountId: cashAccount.id, debit: new Prisma.Decimal(0), credit: amount },
        ] },
      } });
      await tx.financeEntry.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, type: "EXPENSE", category: "Online order refunds",
        description: `Refund for online order ${order.id.slice(-8).toUpperCase()}`, amount,
        paymentMethod: order.paymentMethod ?? "BANK_TRANSFER", reference: providerReference,
        entryDate: refundDate, createdById: actor.userId,
      } });
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: "online_order.refund_recorded", entityType: "OnlineOrder", entityId: order.id,
        metadata: { refundId: refund.id, amount: amount.toString(), providerReference, reason, paymentStatus: nextStatus, journalReference: `ONLINE-REFUND-${refund.id}` },
      } });
      return refund;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ refund: { id: result.id, amount: result.amount.toString(), providerReference: result.providerReference, createdAt: result.createdAt.toISOString() }, replayed: false }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "ONLINE_ORDER_NOT_FOUND") return NextResponse.json({ error: "Order not found." }, { status: 404 });
    if (error instanceof Error && error.message === "ONLINE_ORDER_NOT_REFUNDABLE") return NextResponse.json({ error: "Only verified online-order payments can be refunded." }, { status: 409 });
    if (error instanceof Error && error.message === "ONLINE_ORDER_REFUND_EXCEEDS_BALANCE") return NextResponse.json({ error: "The refund exceeds the remaining refundable balance." }, { status: 409 });
    if (error instanceof Error && error.message === "ONLINE_ORDER_REFUND_CONFLICT") return NextResponse.json({ error: "The order payment changed during this refund. Refresh and try again." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "This refund request was already recorded. Refresh the order before retrying." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "The order changed during this refund. Refresh and try again." }, { status: 409 });
    return failure(error);
  }
}
