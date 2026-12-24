import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
function originAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; } catch { return false; }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; orderId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, orderId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Received quantities are required" }, { status: 400 });
  const p = body as Record<string, unknown>;
  if (!Array.isArray(p.lines) || p.lines.length < 1 || p.lines.length > 100 || typeof p.idempotencyKey !== "string" || p.idempotencyKey.length < 8 || p.idempotencyKey.length > 128) return NextResponse.json({ error: "Invalid receipt details" }, { status: 400 });
  const received = new Map<string, Prisma.Decimal>();
  for (const raw of p.lines) {
    if (!raw || typeof raw !== "object") return NextResponse.json({ error: "Invalid receipt line" }, { status: 400 });
    const line = raw as Record<string, unknown>;
    if (typeof line.lineId !== "string" || typeof line.quantity !== "string" || !/^\d{1,12}(?:\.\d{1,3})?$/.test(line.quantity)) return NextResponse.json({ error: "Each received quantity must be a valid decimal." }, { status: 400 });
    const quantity = new Prisma.Decimal(line.quantity);
    if (!quantity.isPositive() || received.has(line.lineId)) return NextResponse.json({ error: "Received quantities must be positive and each line may appear only once." }, { status: 400 });
    received.set(line.lineId, quantity);
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "purchasing.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const order = await tx.purchaseOrder.findFirst({ where: { id: orderId, organizationId: actor.organizationId, branchId: actor.branchId }, include: { lines: { include: { product: { select: { id: true, name: true, quantityScale: true, trackInventory: true } } } } } });
      if (!order || !["ORDERED", "PARTIALLY_RECEIVED"].includes(order.status)) throw new Error("Purchase order is not open for receiving");
      const known = new Map(order.lines.map(line => [line.id, line]));
      for (const [lineId, quantity] of received) {
        const line = known.get(lineId);
        if (!line) throw new Error("Receipt contains a line outside this purchase order");
        if (!line.product.trackInventory) throw new Error("Non-inventory products cannot be received into stock");
        if (quantity.decimalPlaces() > line.product.quantityScale) throw new Error("Received quantity exceeds product precision");
        if (line.receivedQuantity.plus(quantity).greaterThan(line.orderedQuantity)) throw new Error("Received quantity exceeds the outstanding order quantity");
      }
      for (const [lineId, quantity] of received) {
        const line = known.get(lineId)!;
        const updated = await tx.purchaseOrderLine.updateMany({ where: { id: lineId, receivedQuantity: line.receivedQuantity }, data: { receivedQuantity: { increment: quantity } } });
        if (updated.count !== 1) throw new Error("Purchase order changed concurrently; refresh and retry");
        const idempotencyKey = `PO:${order.id}:${p.idempotencyKey}:${line.productId}`;
        const existing = await tx.inventoryMovement.findFirst({ where: { organizationId: actor.organizationId, idempotencyKey } });
        if (existing) throw new Error("This receipt request has already been processed");
        await tx.inventoryBalance.upsert({
          where: { branchId_productId: { branchId: actor.branchId, productId: line.productId } },
          create: { branchId: actor.branchId, productId: line.productId, quantity },
          update: { quantity: { increment: quantity } },
        });
        await tx.inventoryMovement.create({
          data: { organizationId: actor.organizationId, branchId: actor.branchId, productId: line.productId, actorUserId: actor.userId, type: "RECEIPT", quantity, unitCost: line.unitCost, referenceType: "PURCHASE_ORDER", referenceId: order.id, idempotencyKey, note: `Received against ${order.orderNumber}` },
        });
      }
      const refreshed = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id }, select: { orderedQuantity: true, receivedQuantity: true } });
      const complete = refreshed.every(line => line.receivedQuantity.greaterThanOrEqualTo(line.orderedQuantity));
      const anyReceived = refreshed.some(line => line.receivedQuantity.greaterThan(0));
      const status = complete ? "RECEIVED" : anyReceived ? "PARTIALLY_RECEIVED" : "ORDERED";
      await tx.purchaseOrder.update({ where: { id: order.id }, data: { status, receivedAt: complete ? new Date() : null } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "purchase_order.received", entityType: "PurchaseOrder", entityId: order.id, metadata: { orderNumber: order.orderNumber, lineCount: received.size, status } } });
      return { orderNumber: order.orderNumber, status };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ received: true, ...result });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && /not open|outside|exceeds|non-inventory|already|concurrently/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Inventory changed concurrently. Refresh and retry." }, { status: 409 });
    return NextResponse.json({ error: "Unable to receive purchase order" }, { status: 500 });
  }
}
