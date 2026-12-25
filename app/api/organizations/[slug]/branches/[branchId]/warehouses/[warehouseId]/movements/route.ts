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
  const type = payload.type === "RECEIPT" || payload.type === "DISPATCH" ? payload.type : null;
  const productId = typeof payload.productId === "string" ? payload.productId : "";
  const quantityText = typeof payload.quantity === "string" ? payload.quantity : "";
  const lotCode = typeof payload.lotCode === "string" ? payload.lotCode.trim() : "";
  const expiryText = typeof payload.expiryDate === "string" ? payload.expiryDate : "";
  const unitCostText = typeof payload.unitCost === "string" ? payload.unitCost : "";
  const reference = typeof payload.reference === "string" ? payload.reference.trim() : "";
  const note = typeof payload.note === "string" ? payload.note.trim() : "";
  const idempotencyKey = typeof payload.idempotencyKey === "string" ? payload.idempotencyKey.trim() : "";
  if (!type || !productId || !/^\d{1,15}(?:\.\d{1,3})?$/.test(quantityText) || !idempotencyKey || idempotencyKey.length > 128 || reference.length > 100 || note.length > 500) {
    return NextResponse.json({ error: "Provide a movement type, product, positive quantity, idempotency key and valid reference/note." }, { status: 400 });
  }
  if (type === "RECEIPT" && (lotCode.length < 1 || lotCode.length > 80)) return NextResponse.json({ error: "A lot code of 1–80 characters is required for a warehouse receipt." }, { status: 400 });
  const quantity = new Prisma.Decimal(quantityText);
  if (!quantity.isPositive()) return NextResponse.json({ error: "Quantity must be greater than zero." }, { status: 400 });
  const expiryDate = expiryText ? new Date(expiryText + "T00:00:00.000Z") : null;
  if (expiryText && (!/^\d{4}-\d{2}-\d{2}$/.test(expiryText) || Number.isNaN(expiryDate?.getTime()) || expiryDate?.toISOString().slice(0, 10) !== expiryText)) return NextResponse.json({ error: "Expiry date must be a valid calendar date." }, { status: 400 });
  if (unitCostText && (!/^\d{1,12}(?:\.\d{1,2})?$/.test(unitCostText))) return NextResponse.json({ error: "Unit cost must be a non-negative amount with up to two decimals." }, { status: 400 });
  const unitCost = unitCostText ? new Prisma.Decimal(unitCostText) : null;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    const permission = type === "RECEIPT" ? "purchasing.manage" : "inventory.transfer";
    if (!hasPermission(actor.permissions, permission)) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const warehouse = await tx.warehouse.findFirst({ where: { id: warehouseId, organizationId: actor.organizationId, branchId: actor.branchId, status: "ACTIVE" }, select: { id: true, branchId: true } });
      if (!warehouse) throw new Error("Active warehouse not found for this branch.");
      const product = await tx.product.findFirst({ where: { id: productId, organizationId: actor.organizationId, status: "ACTIVE", trackInventory: true }, select: { id: true, quantityScale: true } });
      if (!product) throw new Error("Active inventory-tracked product not found.");
      if (quantity.decimalPlaces() > product.quantityScale) throw new Error("Quantity exceeds the product's configured precision.");
      const prior = await tx.warehouseMovement.findFirst({ where: { organizationId: actor.organizationId, idempotencyKey } });
      if (prior) {
        if (prior.warehouseId !== warehouseId || prior.productId !== productId || prior.type !== type || !prior.quantity.equals(quantity)) throw new Error("Idempotency key was already used for a different warehouse movement.");
        return { id: prior.id, type: prior.type, quantity: prior.quantity.toString(), replay: true };
      }
      if (type === "RECEIPT") {
        const movement = await tx.warehouseMovement.create({ data: { organizationId: actor.organizationId, warehouseId, productId, actorUserId: actor.userId, type, quantity, reference: reference || null, idempotencyKey, note: note || null } });
        await tx.warehouseLot.create({ data: { organizationId: actor.organizationId, warehouseId, productId, lotCode, expiryDate, receivedQuantity: quantity, remainingQuantity: quantity, unitCost } });
        await tx.warehouseBalance.upsert({ where: { warehouseId_productId: { warehouseId, productId } }, create: { organizationId: actor.organizationId, warehouseId, productId, quantity }, update: { quantity: { increment: quantity } } });
        await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "warehouse.stock.received", entityType: "WarehouseMovement", entityId: movement.id, metadata: { warehouseId, productId, quantity: quantity.toString(), lotCode, expiryDate: expiryDate?.toISOString() ?? null, reference } } });
        return { id: movement.id, type, quantity: quantity.toString(), replay: false };
      }
      const [balance, lots] = await Promise.all([
        tx.warehouseBalance.findUnique({ where: { warehouseId_productId: { warehouseId, productId } }, select: { quantity: true } }),
        tx.warehouseLot.findMany({ where: { organizationId: actor.organizationId, warehouseId, productId, remainingQuantity: { gt: 0 }, OR: [{ expiryDate: null }, { expiryDate: { gt: new Date() } }] }, orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }, { id: "asc" }] }),
      ]);
      const lotAvailable = lots.reduce((sum, lot) => sum.plus(lot.remainingQuantity), new Prisma.Decimal(0));
      const available = Prisma.Decimal.min(balance?.quantity ?? new Prisma.Decimal(0), lotAvailable);
      if (quantity.gt(available)) throw new Error("Dispatch exceeds available non-expired warehouse lot stock.");
      const movement = await tx.warehouseMovement.create({ data: { organizationId: actor.organizationId, warehouseId, productId, actorUserId: actor.userId, type, quantity, reference: reference || null, idempotencyKey, note: note || null } });
      const branchMovement = await tx.inventoryMovement.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, productId, actorUserId: actor.userId, type: "RECEIPT", quantity, referenceType: "WAREHOUSE_DISPATCH", referenceId: movement.id, idempotencyKey: "warehouse-dispatch:" + idempotencyKey, note: "Dispatched from warehouse " + warehouseId + (note ? ": " + note : "") }, select: { id: true } });
      let outstanding = quantity;
      let index = 0;
      for (const lot of lots) {
        if (!outstanding.isPositive()) break;
        const take = Prisma.Decimal.min(outstanding, lot.remainingQuantity);
        const changed = await tx.warehouseLot.updateMany({ where: { id: lot.id, remainingQuantity: { gte: take } }, data: { remainingQuantity: { decrement: take } } });
        if (changed.count !== 1) throw new Error("Warehouse lot changed during dispatch. Retry the operation.");
        index += 1;
        const branchLot = await tx.inventoryLot.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, productId, lotCode: "WH-" + movement.id.slice(-9) + "-" + index, sourceLotCode: lot.sourceLotCode ?? lot.lotCode, expiryDate: lot.expiryDate, receivedQuantity: take, remainingQuantity: take, unitCost: lot.unitCost }, select: { id: true } });
        await tx.inventoryLotAllocation.create({ data: { lotId: branchLot.id, inventoryMovementId: branchMovement.id, quantity: take } });
        outstanding = outstanding.minus(take);
      }
      if (outstanding.isPositive()) throw new Error("Warehouse lot quantities do not reconcile with the dispatch.");
      const warehouseChanged = await tx.warehouseBalance.updateMany({ where: { warehouseId, productId, quantity: { gte: quantity } }, data: { quantity: { decrement: quantity } } });
      if (warehouseChanged.count !== 1) throw new Error("Warehouse balance changed during dispatch.");
      await tx.inventoryBalance.upsert({ where: { branchId_productId: { branchId: actor.branchId, productId } }, create: { branchId: actor.branchId, productId, quantity }, update: { quantity: { increment: quantity } } });
      await tx.warehouseMovement.update({ where: { id: movement.id }, data: { inventoryMovementId: branchMovement.id } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "warehouse.stock.dispatched", entityType: "WarehouseMovement", entityId: movement.id, metadata: { warehouseId, productId, quantity: quantity.toString(), inventoryMovementId: branchMovement.id, reference } } });
      return { id: movement.id, type, quantity: quantity.toString(), replay: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ movement: result }, { status: result.replay ? 200 : 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Warehouse stock changed concurrently. Retry the movement." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "That lot code or idempotency key has already been used." }, { status: 409 });
    if (error instanceof Error && /not found|precision|exceeds|already used|changed during|do not reconcile|balance changed/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ error: "Unable to record warehouse movement" }, { status: 500 });
  }
}
