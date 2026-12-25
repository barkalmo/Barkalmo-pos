import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const [products, warehouses] = await Promise.all([
      prisma.product.findMany({ where: { organizationId: actor.organizationId, status: "ACTIVE", trackInventory: true }, orderBy: { name: "asc" }, select: { id: true, name: true, sku: true, quantityScale: true, unitOfMeasure: true } }),
      prisma.warehouse.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId },
      orderBy: [{ status: "asc" }, { name: "asc" }],
      include: {
        balances: { where: { quantity: { gt: 0 } }, include: { product: { select: { id: true, name: true, sku: true, unitOfMeasure: true, quantityScale: true } } }, orderBy: { product: { name: "asc" } } },
        movements: { orderBy: { createdAt: "desc" }, take: 12, include: { product: { select: { name: true, sku: true } }, actor: { select: { displayName: true } } } },
        lots: { where: { remainingQuantity: { gt: 0 } }, orderBy: [{ expiryDate: "asc" }, { receivedAt: "asc" }], include: { product: { select: { id: true, name: true, sku: true, unitOfMeasure: true } } } },
        _count: { select: { lots: true } },
      },
    }),
    ]);
    return NextResponse.json({ products, warehouses: warehouses.map(w => ({
      id: w.id, code: w.code, name: w.name, status: w.status, lotCount: w._count.lots,
      balances: w.balances.map(b => ({ product: b.product, quantity: b.quantity.toString() })),
      lots: w.lots.map(l => ({ id: l.id, lotCode: l.lotCode, sourceLotCode: l.sourceLotCode, purchaseOrderId: l.purchaseOrderId, purchaseOrderLineId: l.purchaseOrderLineId, expiryDate: l.expiryDate?.toISOString() ?? null, receivedQuantity: l.receivedQuantity.toString(), remainingQuantity: l.remainingQuantity.toString(), unitCost: l.unitCost?.toString() ?? null, receivedAt: l.receivedAt.toISOString(), product: l.product })),
      movements: w.movements.map(m => ({ id: m.id, type: m.type, quantity: m.quantity.toString(), reference: m.reference, note: m.note, createdAt: m.createdAt.toISOString(), product: m.product, actorName: m.actor.displayName })),
    })) });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load warehouses" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const name = typeof payload.name === "string" ? payload.name.trim() : "";
  const code = typeof payload.code === "string" ? payload.code.trim().toUpperCase() : "";
  if (name.length < 2 || name.length > 100 || !/^[A-Z0-9][A-Z0-9_-]{1,19}$/.test(code)) return NextResponse.json({ error: "Enter a warehouse name and a 2–20 character code using letters, numbers, hyphens or underscores." }, { status: 400 });
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.transfer")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const warehouse = await prisma.warehouse.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, name, code }, select: { id: true, name: true, code: true, status: true } });
    await prisma.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "warehouse.created", entityType: "Warehouse", entityId: warehouse.id, metadata: { name, code } } });
    return NextResponse.json({ warehouse }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "A warehouse with that code already exists in this organization." }, { status: 409 });
    return NextResponse.json({ error: "Unable to create warehouse" }, { status: 500 });
  }
}


export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const warehouseId = typeof payload.warehouseId === "string" ? payload.warehouseId : "";
  const status = payload.status;
  if (!warehouseId || (status !== "ACTIVE" && status !== "INACTIVE")) {
    return NextResponse.json({ error: "A warehouse and valid status are required." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.transfer")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const warehouse = await tx.warehouse.findFirst({
        where: { id: warehouseId, organizationId: actor.organizationId, branchId: actor.branchId },
        select: { id: true, name: true, status: true },
      });
      if (!warehouse) throw new Error("WAREHOUSE_NOT_FOUND");
      if (warehouse.status === status) return warehouse;
      if (status === "INACTIVE") {
        const stock = await tx.warehouseBalance.aggregate({
          where: { organizationId: actor.organizationId, warehouseId, quantity: { gt: 0 } },
          _sum: { quantity: true },
        });
        if (stock._sum.quantity && stock._sum.quantity.gt(0)) throw new Error("WAREHOUSE_HAS_STOCK");
      }
      const updated = await tx.warehouse.update({
        where: { id: warehouse.id },
        data: { status },
        select: { id: true, name: true, status: true },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          actorUserId: actor.userId,
          action: status === "INACTIVE" ? "warehouse.deactivated" : "warehouse.activated",
          entityType: "Warehouse",
          entityId: warehouse.id,
          metadata: { previousStatus: warehouse.status, status },
        },
      });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ warehouse: result });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.message === "WAREHOUSE_NOT_FOUND") return NextResponse.json({ error: "Warehouse not found in this branch." }, { status: 404 });
    if (error instanceof Error && error.message === "WAREHOUSE_HAS_STOCK") return NextResponse.json({ error: "Dispatch or transfer all available stock before deactivating this warehouse." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Warehouse stock changed during this update. Refresh and try again." }, { status: 409 });
    return NextResponse.json({ error: "Unable to update warehouse status" }, { status: 500 });
  }
}
