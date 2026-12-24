import { NextRequest, NextResponse } from "next/server";
import { OnlineOrderStatus } from "@/generated/prisma/client";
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

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "online_orders.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const orders = await prisma.onlineOrder.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
      include: { lines: { orderBy: { createdAt: "asc" }, select: { id: true, productName: true, sku: true, quantity: true, unitPrice: true, lineTotal: true } } },
    });
    return NextResponse.json({ orders: orders.map(order => ({
      id: order.id, reference: order.id.slice(-8).toUpperCase(), customerName: order.customerName,
      customerPhone: order.customerPhone, customerEmail: order.customerEmail,
      fulfillmentType: order.fulfillmentType, deliveryAddress: order.deliveryAddress,
      customerNote: order.customerNote, status: order.status, subtotal: order.subtotal.toString(),
      total: order.total.toString(), createdAt: order.createdAt.toISOString(), updatedAt: order.updatedAt.toISOString(),
      lines: order.lines.map(line => ({ ...line, quantity: line.quantity.toString(), unitPrice: line.unitPrice.toString(), lineTotal: line.lineTotal.toString() })),
    })) });
  } catch (error) { return failure(error); }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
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
    const current = await prisma.onlineOrder.findFirst({ where: { id: orderId, organizationId: actor.organizationId, branchId: actor.branchId }, select: { id: true, status: true } });
    if (!current) return NextResponse.json({ error: "Order not found." }, { status: 404 });
    const allowed: Record<OnlineOrderStatus, OnlineOrderStatus[]> = {
      NEW: ["CONFIRMED", "CANCELLED"],
      CONFIRMED: ["READY", "CANCELLED"],
      READY: ["FULFILLED", "CANCELLED"],
      FULFILLED: [],
      CANCELLED: [],
    };
    if (!allowed[current.status].includes(status as OnlineOrderStatus)) {
      return NextResponse.json({ error: "That status change is not allowed for this order." }, { status: 409 });
    }
    const updated = await prisma.$transaction(async tx => {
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
    });
    return NextResponse.json({ order: { id: updated.id, status: updated.status, updatedAt: updated.updatedAt.toISOString() } });
  } catch (error) {
    if (error instanceof Error && error.message === "ORDER_STATUS_CONFLICT") return NextResponse.json({ error: "This order was updated by another staff member. Refresh and try again." }, { status: 409 });
    return failure(error);
  }
}
