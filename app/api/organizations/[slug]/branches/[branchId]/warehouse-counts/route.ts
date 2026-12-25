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
    const sessions = await prisma.warehouseCountSession.findMany({
      where: { organizationId: actor.organizationId, warehouse: { branchId: actor.branchId } },
      orderBy: { createdAt: "desc" }, take: 50,
      include: { warehouse: { select: { id: true, code: true, name: true } }, createdBy: { select: { displayName: true } }, lines: { select: { countedQuantity: true, variance: true } } },
    });
    return NextResponse.json({ sessions: sessions.map(s => ({
      id: s.id, reference: s.reference, status: s.status, note: s.note, warehouse: s.warehouse,
      createdAt: s.createdAt.toISOString(), submittedAt: s.submittedAt?.toISOString() ?? null,
      approvedAt: s.approvedAt?.toISOString() ?? null, createdBy: s.createdBy.displayName,
      lineCount: s.lines.length, countedLineCount: s.lines.filter(l => l.countedQuantity !== null).length,
      varianceLineCount: s.lines.filter(l => l.variance !== null && !l.variance.isZero()).length,
    })) });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load warehouse stocktakes" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const warehouseId = typeof payload.warehouseId === "string" ? payload.warehouseId : "";
  const note = typeof payload.note === "string" ? payload.note.trim() : "";
  const requestedReference = typeof payload.reference === "string" ? payload.reference.trim().toUpperCase() : "";
  if (!warehouseId || note.length > 500 || (requestedReference && !/^[A-Z0-9][A-Z0-9._/-]{1,39}$/.test(requestedReference))) return NextResponse.json({ error: "Choose a warehouse and check the reference and note." }, { status: 400 });
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.count.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const session = await prisma.$transaction(async tx => {
      const warehouse = await tx.warehouse.findFirst({ where: { id: warehouseId, organizationId: actor.organizationId, branchId: actor.branchId, status: "ACTIVE" }, select: { id: true } });
      if (!warehouse) throw new Error("Active warehouse not found in this branch.");
      const lots = await tx.warehouseLot.findMany({
        where: { organizationId: actor.organizationId, warehouseId, remainingQuantity: { gte: 0 } },
        orderBy: [{ product: { name: "asc" } }, { expiryDate: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }, { id: "asc" }],
        select: { id: true, productId: true, lotCode: true, remainingQuantity: true },
      });
      if (!lots.length) throw new Error("No warehouse lots are available to count.");
      const [balances, lotTotals] = await Promise.all([
        tx.warehouseBalance.findMany({ where: { organizationId: actor.organizationId, warehouseId }, select: { productId: true, quantity: true } }),
        tx.warehouseLot.groupBy({ by: ["productId"], where: { organizationId: actor.organizationId, warehouseId }, _sum: { remainingQuantity: true } }),
      ]);
      const totals = new Map(lotTotals.map(item => [item.productId, item._sum.remainingQuantity ?? new Prisma.Decimal(0)]));
      const balanceByProduct = new Map(balances.map(item => [item.productId, item.quantity]));
      for (const productId of new Set([...totals.keys(), ...balanceByProduct.keys()])) {
        if (!(totals.get(productId) ?? new Prisma.Decimal(0)).equals(balanceByProduct.get(productId) ?? new Prisma.Decimal(0))) {
          throw new Error("Warehouse balances do not match the lot ledger. Reconcile before opening a stocktake.");
        }
      }
      const reference = requestedReference || `WST-${new Date().toISOString().slice(0,10).replace(/-/g,"")}-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
      const created = await tx.warehouseCountSession.create({
        data: { organizationId: actor.organizationId, warehouseId, reference, note: note || null, createdById: actor.userId,
          lines: { create: lots.map(l => ({ organizationId: actor.organizationId, warehouseLotId: l.id, productId: l.productId, lotCode: l.lotCode, expectedQuantity: l.remainingQuantity })) } },
        select: { id: true, reference: true, status: true, createdAt: true, _count: { select: { lines: true } } },
      });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "warehouse.count.created", entityType: "WarehouseCountSession", entityId: created.id, metadata: { warehouseId, reference, lineCount: lots.length } } });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ session: { id: session.id, reference: session.reference, status: session.status, createdAt: session.createdAt.toISOString(), lineCount: session._count.lines } }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Warehouse stock changed while the count was opening. Retry." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "That stocktake reference already exists for this warehouse." }, { status: 409 });
    if (error instanceof Error && /not found|No warehouse lots/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ error: "Unable to create warehouse stocktake" }, { status: 500 });
  }
}
