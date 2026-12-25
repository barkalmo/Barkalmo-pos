import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; warehouseId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, warehouseId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const destinationWarehouseId = typeof payload.destinationWarehouseId === "string" ? payload.destinationWarehouseId : "";
  const productId = typeof payload.productId === "string" ? payload.productId : "";
  const quantityText = typeof payload.quantity === "string" ? payload.quantity : "";
  const reference = typeof payload.reference === "string" ? payload.reference.trim() : "";
  const note = typeof payload.note === "string" ? payload.note.trim() : "";
  const idempotencyKey = typeof payload.idempotencyKey === "string" ? payload.idempotencyKey.trim() : "";
  if (!destinationWarehouseId || destinationWarehouseId === warehouseId || !productId || !/^\d{1,15}(?:\.\d{1,3})?$/.test(quantityText) || !idempotencyKey || idempotencyKey.length > 100 || reference.length > 100 || note.length > 500) {
    return NextResponse.json({ error: "Provide a different destination warehouse, product, positive quantity, idempotency key and valid reference/note." }, { status: 400 });
  }
  const quantity = new Prisma.Decimal(quantityText);
  if (!quantity.isPositive()) return NextResponse.json({ error: "Quantity must be greater than zero." }, { status: 400 });
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.transfer")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const [source, destination, product] = await Promise.all([
        tx.warehouse.findFirst({ where: { id: warehouseId, organizationId: actor.organizationId, branchId: actor.branchId, status: "ACTIVE" }, select: { id: true, branchId: true } }),
        tx.warehouse.findFirst({ where: { id: destinationWarehouseId, organizationId: actor.organizationId, status: "ACTIVE", branch: { status: "ACTIVE" } }, select: { id: true, branchId: true } }),
        tx.product.findFirst({ where: { id: productId, organizationId: actor.organizationId, status: "ACTIVE", trackInventory: true }, select: { id: true, quantityScale: true } }),
      ]);
      if (!source || !destination) throw new Error("Active source and destination warehouses in this organization are required.");
      if (source.id === destination.id) throw new Error("Source and destination warehouses must be different.");
      if (!actor.isPlatformAdmin) {
        const membership = await tx.membership.findFirst({ where: { id: actor.membershipId!, organizationId: actor.organizationId, userId: actor.userId, status: "ACTIVE" }, include: { branches: { select: { branchId: true } } } });
        if (!membership?.branches.some(item => item.branchId === destination.branchId)) throw new Error("Destination branch access denied.");
      }
      if (!product) throw new Error("Active inventory-tracked product not found.");
      if (quantity.decimalPlaces() > product.quantityScale) throw new Error("Quantity exceeds the product's configured precision.");
      const prior = await tx.warehouseMovement.findFirst({ where: { organizationId: actor.organizationId, idempotencyKey: "transfer:" + idempotencyKey } });
      if (prior) {
        if (prior.warehouseId !== warehouseId || prior.productId !== productId || prior.type !== "DISPATCH" || !prior.quantity.equals(quantity)) throw new Error("Idempotency key was already used for a different transfer.");
        const pairedReceipt = await tx.warehouseMovement.findFirst({ where: { organizationId: actor.organizationId, warehouseId: destination.id, productId, type: "RECEIPT", idempotencyKey: "transfer-receipt:" + idempotencyKey } });
        if (!pairedReceipt || !pairedReceipt.quantity.equals(quantity)) throw new Error("The original transfer receipt could not be reconciled.");
        return { dispatchId: prior.id, receiptId: pairedReceipt.id, replay: true };
      }
      const lots = await tx.warehouseLot.findMany({
        where: { organizationId: actor.organizationId, warehouseId, productId, remainingQuantity: { gt: 0 }, OR: [{ expiryDate: null }, { expiryDate: { gt: new Date() } }] },
        orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }, { id: "asc" }],
      });
      const available = lots.reduce((sum, lot) => sum.plus(lot.remainingQuantity), new Prisma.Decimal(0));
      const balance = await tx.warehouseBalance.findUnique({ where: { warehouseId_productId: { warehouseId, productId } }, select: { quantity: true } });
      if (quantity.gt(Prisma.Decimal.min(balance?.quantity ?? new Prisma.Decimal(0), available))) throw new Error("Transfer exceeds available non-expired warehouse lot stock.");
      const dispatch = await tx.warehouseMovement.create({ data: { organizationId: actor.organizationId, warehouseId, productId, actorUserId: actor.userId, type: "DISPATCH", quantity, reference: reference || null, idempotencyKey: "transfer:" + idempotencyKey, note: note || "Inter-warehouse transfer" } });
      const receipt = await tx.warehouseMovement.create({ data: { organizationId: actor.organizationId, warehouseId: destination.id, productId, actorUserId: actor.userId, type: "RECEIPT", quantity, reference: reference || dispatch.id, idempotencyKey: "transfer-receipt:" + idempotencyKey, note: "Transfer from warehouse " + source.id + (note ? ": " + note : "") } });
      let remaining = quantity;
      let lotIndex = 0;
      for (const lot of lots) {
        if (!remaining.isPositive()) break;
        const take = Prisma.Decimal.min(remaining, lot.remainingQuantity);
        const changed = await tx.warehouseLot.updateMany({ where: { id: lot.id, remainingQuantity: { gte: take } }, data: { remainingQuantity: { decrement: take } } });
        if (changed.count !== 1) throw new Error("Source lot changed during transfer. Retry the operation.");
        lotIndex += 1;
        await tx.warehouseLot.create({ data: {
          organizationId: actor.organizationId, warehouseId: destination.id, productId,
          lotCode: "TR-" + receipt.id.slice(-8) + "-" + lotIndex,
          sourceLotCode: lot.sourceLotCode ?? lot.lotCode, expiryDate: lot.expiryDate,
          receivedQuantity: take, remainingQuantity: take, unitCost: lot.unitCost,
        } });
        remaining = remaining.minus(take);
      }
      if (remaining.isPositive()) throw new Error("Source lot quantities do not reconcile with the transfer.");
      const sourceChanged = await tx.warehouseBalance.updateMany({ where: { warehouseId, productId, quantity: { gte: quantity } }, data: { quantity: { decrement: quantity } } });
      if (sourceChanged.count !== 1) throw new Error("Source warehouse balance changed during transfer.");
      await tx.warehouseBalance.upsert({ where: { warehouseId_productId: { warehouseId: destination.id, productId } }, create: { organizationId: actor.organizationId, warehouseId: destination.id, productId, quantity }, update: { quantity: { increment: quantity } } });
      await tx.auditEvent.createMany({ data: [
        { organizationId: actor.organizationId, branchId: source.branchId, actorUserId: actor.userId, action: "warehouse.transfer.dispatched", entityType: "WarehouseMovement", entityId: dispatch.id, metadata: { sourceWarehouseId: source.id, destinationWarehouseId: destination.id, productId, quantity: quantity.toString(), pairedMovementId: receipt.id, reference } },
        { organizationId: actor.organizationId, branchId: destination.branchId, actorUserId: actor.userId, action: "warehouse.transfer.received", entityType: "WarehouseMovement", entityId: receipt.id, metadata: { sourceWarehouseId: source.id, destinationWarehouseId: destination.id, productId, quantity: quantity.toString(), pairedMovementId: dispatch.id, reference } },
      ] });
      return { dispatchId: dispatch.id, receiptId: receipt.id, replay: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ transfer: result }, { status: result.replay ? 200 : 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Warehouse stock changed concurrently. Retry the transfer." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "That transfer idempotency key has already been used." }, { status: 409 });
    if (error instanceof Error && /not found|access denied|precision|exceeds|already used|different|changed during|do not reconcile|balance changed/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ error: "Unable to record warehouse transfer" }, { status: 500 });
  }
}
