import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; orderId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, orderId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  const p = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const warehouseId = typeof p.warehouseId === "string" ? p.warehouseId : "";
  const idempotencyKey = typeof p.idempotencyKey === "string" ? p.idempotencyKey.trim() : "";
  if (!warehouseId || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey) || !Array.isArray(p.lines) || p.lines.length < 1 || p.lines.length > 100) {
    return NextResponse.json({ error: "Choose a warehouse and provide valid receipt lines." }, { status: 400 });
  }
  const lines = new Map<string, { quantity: Prisma.Decimal; lotCode: string; expiryDate: Date | null }>();
  for (const raw of p.lines) {
    if (!raw || typeof raw !== "object") return NextResponse.json({ error: "Invalid receipt line." }, { status: 400 });
    const line = raw as Record<string, unknown>;
    if (typeof line.lineId !== "string" || typeof line.quantity !== "string" || !/^\d{1,12}(?:\.\d{1,3})?$/.test(line.quantity) ||
      typeof line.lotCode !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,59}$/.test(line.lotCode.trim())) {
      return NextResponse.json({ error: "Each line requires a valid quantity and lot/batch code." }, { status: 400 });
    }
    let expiryDate: Date | null = null;
    if (line.expiryDate !== undefined && line.expiryDate !== null && line.expiryDate !== "") {
      if (typeof line.expiryDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(line.expiryDate)) return NextResponse.json({ error: "Expiry dates must use YYYY-MM-DD." }, { status: 400 });
      expiryDate = new Date(line.expiryDate + "T00:00:00.000Z");
      if (Number.isNaN(expiryDate.getTime()) || expiryDate.toISOString().slice(0,10) !== line.expiryDate) return NextResponse.json({ error: "Expiry date is invalid." }, { status: 400 });
    }
    const quantity = new Prisma.Decimal(line.quantity);
    if (!quantity.isPositive() || lines.has(line.lineId)) return NextResponse.json({ error: "Quantities must be positive and each order line may appear once." }, { status: 400 });
    lines.set(line.lineId, { quantity, lotCode: line.lotCode.trim(), expiryDate });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "purchasing.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const warehouse = await tx.warehouse.findFirst({ where: { id: warehouseId, organizationId: actor.organizationId, branchId: actor.branchId, status: "ACTIVE" }, select: { id: true } });
      if (!warehouse) throw new Error("Select an active warehouse belonging to this branch.");
      const order = await tx.purchaseOrder.findFirst({
        where: { id: orderId, organizationId: actor.organizationId, branchId: actor.branchId },
        include: { supplier: { select: { id: true } }, lines: { include: { product: { select: { id: true, name: true, quantityScale: true, trackInventory: true } } } } },
      });
      if (!order) throw new Error("Purchase order not found for this branch.");
      const priorMovements = await tx.warehouseMovement.findMany({
        where: { organizationId: actor.organizationId, idempotencyKey: { in: [...lines.keys()].map(lineId => {
          const line = order.lines.find(candidate => candidate.id === lineId);
          return line ? `PO-WH:${order.id}:${idempotencyKey}:${line.productId}` : "invalid";
        }) } },
        select: { id: true, warehouseId: true, productId: true, quantity: true, type: true, idempotencyKey: true },
      });
      if (priorMovements.length > 0) {
        const replayMatches = priorMovements.length === lines.size && [...lines.entries()].every(([lineId, item]) => {
          const line = order.lines.find(candidate => candidate.id === lineId);
          const movement = line && priorMovements.find(candidate => candidate.idempotencyKey === `PO-WH:${order.id}:${idempotencyKey}:${line.productId}`);
          return Boolean(line && movement && movement.warehouseId === warehouseId && movement.productId === line.productId && movement.type === "RECEIPT" && movement.quantity.equals(item.quantity));
        });
        if (replayMatches) return { orderNumber: order.orderNumber, status: order.status, warehouseId, receivedLines: lines.size, replay: true };
        throw new Error("Receipt idempotency key was already used for a different request.");
      }
      if (!["ORDERED", "PARTIALLY_RECEIVED"].includes(order.status)) throw new Error("Purchase order is not open for receiving.");
      const known = new Map(order.lines.map(line => [line.id, line]));
      for (const [lineId, item] of lines) {
        const line = known.get(lineId);
        if (!line) throw new Error("Receipt contains a line outside this purchase order.");
        if (!line.product.trackInventory) throw new Error("Non-inventory products cannot be received into warehouse stock.");
        if (item.quantity.decimalPlaces() > line.product.quantityScale) throw new Error("Received quantity exceeds product precision.");
        if (line.receivedQuantity.plus(item.quantity).greaterThan(line.orderedQuantity)) throw new Error("Received quantity exceeds the outstanding purchase order quantity.");
      }
      for (const [lineId, item] of lines) {
        const line = known.get(lineId)!;
        const changed = await tx.purchaseOrderLine.updateMany({ where: { id: line.id, receivedQuantity: line.receivedQuantity }, data: { receivedQuantity: { increment: item.quantity } } });
        if (changed.count !== 1) throw new Error("Purchase order changed concurrently. Refresh and retry.");
        const movementKey = `PO-WH:${order.id}:${idempotencyKey}:${line.productId}`;
        const movement = await tx.warehouseMovement.create({
          data: { organizationId: actor.organizationId, warehouseId, productId: line.productId, actorUserId: actor.userId, type: "RECEIPT", quantity: item.quantity, reference: order.orderNumber, idempotencyKey: movementKey, note: `Purchase order ${order.orderNumber} · ${order.supplier.id}` },
          select: { id: true },
        });
        const existingLot = await tx.warehouseLot.findUnique({
          where: { warehouseId_productId_lotCode: { warehouseId, productId: line.productId, lotCode: item.lotCode } },
          select: { id: true, purchaseOrderId: true, purchaseOrderLineId: true, supplierId: true, expiryDate: true, unitCost: true },
        });
        let lotId: string;
        if (existingLot) {
          const sameExpiry = (existingLot.expiryDate?.toISOString().slice(0, 10) ?? null) === (item.expiryDate?.toISOString().slice(0, 10) ?? null);
          const sameCost = (existingLot.unitCost?.toString() ?? null) === line.unitCost.toString();
          if (existingLot.purchaseOrderId !== order.id || existingLot.purchaseOrderLineId !== line.id || existingLot.supplierId !== order.supplierId || !sameExpiry || !sameCost) {
            throw new Error("That lot code already exists with different purchase order, supplier, expiry or cost details.");
          }
          lotId = existingLot.id;
          await tx.warehouseLot.update({ where: { id: existingLot.id }, data: { receivedQuantity: { increment: item.quantity }, remainingQuantity: { increment: item.quantity } } });
        } else {
          const lot = await tx.warehouseLot.create({
            data: { organizationId: actor.organizationId, warehouseId, productId: line.productId, lotCode: item.lotCode, purchaseOrderId: order.id, purchaseOrderLineId: line.id, supplierId: order.supplierId, expiryDate: item.expiryDate, receivedQuantity: item.quantity, remainingQuantity: item.quantity, unitCost: line.unitCost },
            select: { id: true },
          });
          lotId = lot.id;
        }
        await tx.warehouseBalance.upsert({
          where: { warehouseId_productId: { warehouseId, productId: line.productId } },
          create: { organizationId: actor.organizationId, warehouseId, productId: line.productId, quantity: item.quantity },
          update: { quantity: { increment: item.quantity } },
        });
        await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "warehouse.purchase_order.received", entityType: "WarehouseLot", entityId: lotId, metadata: { orderId: order.id, orderNumber: order.orderNumber, supplierId: order.supplierId, warehouseId, productId: line.productId, quantity: item.quantity.toString(), lotCode: item.lotCode, movementId: movement.id } } });
      }
      const refreshed = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id }, select: { orderedQuantity: true, receivedQuantity: true } });
      const complete = refreshed.every(line => line.receivedQuantity.greaterThanOrEqualTo(line.orderedQuantity));
      const anyReceived = refreshed.some(line => line.receivedQuantity.greaterThan(0));
      const status = complete ? "RECEIVED" : anyReceived ? "PARTIALLY_RECEIVED" : "ORDERED";
      await tx.purchaseOrder.update({ where: { id: order.id }, data: { status, receivedAt: complete ? new Date() : null } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "purchase_order.warehouse_receipt_completed", entityType: "PurchaseOrder", entityId: order.id, metadata: { orderNumber: order.orderNumber, warehouseId, lineCount: lines.size, status } } });
      return { orderNumber: order.orderNumber, status, warehouseId, receivedLines: lines.size, replay: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ received: true, ...result }, { status: result.replay ? 200 : 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Stock or order changed concurrently. Refresh and retry." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "That lot code already exists in this warehouse for this product." }, { status: 409 });
    if (error instanceof Error && /not open|not found|outside|exceeds|Non-inventory|already processed|already used|different request|concurrently|active warehouse|lot code/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ error: "Unable to receive purchase order into warehouse" }, { status: 500 });
  }
}
