import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; countId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, countId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.count.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const approved = await prisma.$transaction(async tx => {
      const session = await tx.warehouseCountSession.findFirst({
        where: { id: countId, organizationId: actor.organizationId, warehouse: { branchId: actor.branchId } },
        include: { warehouse: { select: { id: true, status: true } }, lines: { orderBy: [{ productId: "asc" }, { warehouseLotId: "asc" }] } },
      });
      if (!session) throw new Error("Warehouse stocktake not found.");
      if (session.status !== "SUBMITTED") throw new Error("Only a submitted warehouse stocktake can be approved.");
      if (session.warehouse.status !== "ACTIVE") throw new Error("Warehouse is not active.");
      if (!session.lines.length || session.lines.some(l => l.countedQuantity === null || l.variance === null)) throw new Error("Warehouse stocktake has incomplete counts.");

      const currentLots = await tx.warehouseLot.findMany({
        where: { organizationId: actor.organizationId, warehouseId: session.warehouseId },
        orderBy: [{ productId: "asc" }, { id: "asc" }],
        select: { id: true, productId: true, remainingQuantity: true },
      });
      if (currentLots.length !== session.lines.length) throw new Error("Warehouse lot inventory changed after counting began. Start a fresh stocktake.");
      const lotById = new Map(currentLots.map(l => [l.id, l]));
      for (const line of session.lines) {
        const current = lotById.get(line.warehouseLotId);
        if (!current || current.productId !== line.productId || !current.remainingQuantity.equals(line.expectedQuantity)) {
          throw new Error("A warehouse lot changed after counting began. Reconcile movements and start a fresh stocktake.");
        }
      }

      const productIds = [...new Set(session.lines.map(l => l.productId))];
      const varianceByProduct = new Map<string, Prisma.Decimal>();
      for (const line of session.lines) {
        const variance = line.variance!;
        varianceByProduct.set(line.productId, (varianceByProduct.get(line.productId) ?? new Prisma.Decimal(0)).plus(variance));
        if (variance.isZero()) continue;
        const movement = await tx.warehouseMovement.create({
          data: {
            organizationId: actor.organizationId, warehouseId: session.warehouseId, productId: line.productId,
            actorUserId: actor.userId, type: "COUNT_VARIANCE", quantity: variance,
            reference: session.reference, idempotencyKey: `warehouse-count:${session.id}:${line.id}`,
            note: `Approved warehouse count for lot ${line.lotCode}${line.note ? `: ${line.note}` : ""}`,
          }, select: { id: true },
        });
        const changed = await tx.warehouseLot.updateMany({
          where: { id: line.warehouseLotId, organizationId: actor.organizationId, warehouseId: session.warehouseId, remainingQuantity: line.expectedQuantity },
          data: { remainingQuantity: line.countedQuantity! },
        });
        if (changed.count !== 1) throw new Error("Warehouse lot changed while applying its count.");
        await tx.auditEvent.create({
          data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "warehouse.count.variance.applied", entityType: "WarehouseMovement", entityId: movement.id,
            metadata: { sessionId: session.id, reference: session.reference, warehouseId: session.warehouseId, lotId: line.warehouseLotId, lotCode: line.lotCode, productId: line.productId, expected: line.expectedQuantity.toString(), counted: line.countedQuantity!.toString(), variance: variance.toString() } },
        });
      }

      for (const productId of productIds) {
        const lotTotal = await tx.warehouseLot.aggregate({ where: { organizationId: actor.organizationId, warehouseId: session.warehouseId, productId }, _sum: { remainingQuantity: true } });
        const total = lotTotal._sum.remainingQuantity ?? new Prisma.Decimal(0);
        const existing = await tx.warehouseBalance.findUnique({ where: { warehouseId_productId: { warehouseId: session.warehouseId, productId } }, select: { quantity: true } });
        const expectedAggregate = session.lines.filter(l => l.productId === productId).reduce((sum, l) => sum.plus(l.expectedQuantity), new Prisma.Decimal(0));
        if (!existing?.quantity.equals(expectedAggregate) && !(existing === null && expectedAggregate.isZero())) {
          throw new Error("Warehouse balance does not match its lot ledger. Reconcile before approving the count.");
        }
        await tx.warehouseBalance.upsert({
          where: { warehouseId_productId: { warehouseId: session.warehouseId, productId } },
          create: { organizationId: actor.organizationId, warehouseId: session.warehouseId, productId, quantity: total },
          update: { quantity: total },
        });
      }

      const changed = await tx.warehouseCountSession.updateMany({
        where: { id: session.id, organizationId: actor.organizationId, status: "SUBMITTED" },
        data: { status: "APPROVED", approvedById: actor.userId, approvedAt: new Date() },
      });
      if (changed.count !== 1) throw new Error("Stocktake status changed during approval.");
      await tx.auditEvent.create({
        data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "warehouse.count.approved", entityType: "WarehouseCountSession", entityId: session.id,
          metadata: { reference: session.reference, warehouseId: session.warehouseId, lineCount: session.lines.length, varianceLineCount: session.lines.filter(l => !l.variance!.isZero()).length } },
      });
      return { id: session.id, reference: session.reference, status: "APPROVED" as const, lineCount: session.lines.length };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ session: approved });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Warehouse stock changed concurrently. Retry the approval." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ error: "This stocktake has already generated its variance movements." }, { status: 409 });
    if (error instanceof Error && /not found|Only a submitted|not active|incomplete|changed after|changed while|does not match|status changed/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: /not found/.test(error.message) ? 404 : 409 });
    return NextResponse.json({ error: "Unable to approve warehouse stocktake" }, { status: 500 });
  }
}
