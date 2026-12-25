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

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; countId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, countId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.count.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const session = await tx.inventoryCountSession.findFirst({
        where: { id: countId, organizationId: actor.organizationId, branchId: actor.branchId },
        include: { lines: { orderBy: { productId: "asc" } } },
      });
      if (!session) throw new Error("Stocktake session not found");
      if (session.status !== "SUBMITTED") throw new Error("Only a submitted stocktake can be approved.");
      if (session.lines.some(line => line.countedQuantity === null || line.variance === null)) throw new Error("Stocktake contains incomplete counts.");

      for (const line of session.lines) {
        const current = await tx.inventoryBalance.findUnique({
          where: { branchId_productId: { branchId: actor.branchId, productId: line.productId } },
          select: { quantity: true },
        });
        const currentQuantity = current?.quantity ?? new Prisma.Decimal(0);
        if (!currentQuantity.equals(line.expectedQuantity)) {
          throw new Error("Stock changed after this stocktake began. Reconcile the branch movements and create a fresh count before approval.");
        }
        const variance = line.variance!;
        if (variance.isZero()) continue;
        const movement = await tx.inventoryMovement.create({
          data: {
            organizationId: actor.organizationId, branchId: actor.branchId, productId: line.productId,
            actorUserId: actor.userId, type: "COUNT_VARIANCE", quantity: variance,
            referenceType: "INVENTORY_COUNT", referenceId: session.id,
            idempotencyKey: `stocktake:${session.id}:${line.productId}`,
            note: `Approved stocktake ${session.reference}${line.note ? `: ${line.note}` : ""}`,
          },
          select: { id: true },
        });
        if (variance.isPositive()) {
          const lot = await tx.inventoryLot.create({
            data: {
              organizationId: actor.organizationId, branchId: actor.branchId, productId: line.productId,
              lotCode: `COUNT-${movement.id}`, receivedQuantity: variance, remainingQuantity: variance,
            }, select: { id: true },
          });
          await tx.inventoryLotAllocation.create({ data: { lotId: lot.id, inventoryMovementId: movement.id, quantity: variance } });
        } else {
          let outstanding = variance.abs();
          const lots = await tx.inventoryLot.findMany({
            where: { organizationId: actor.organizationId, branchId: actor.branchId, productId: line.productId, remainingQuantity: { gt: 0 } },
            orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }, { id: "asc" }],
            select: { id: true, remainingQuantity: true },
          });
          const allocations: { lotId: string; quantity: Prisma.Decimal }[] = [];
          for (const lot of lots) {
            if (!outstanding.isPositive()) break;
            const take = Prisma.Decimal.min(outstanding, lot.remainingQuantity);
            const changed = await tx.inventoryLot.updateMany({
              where: { id: lot.id, remainingQuantity: { gte: take } },
              data: { remainingQuantity: { decrement: take } },
            });
            if (changed.count !== 1) throw new Error("Lot stock changed while approving the count. Retry approval.");
            allocations.push({ lotId: lot.id, quantity: take });
            outstanding = outstanding.minus(take);
          }
          if (outstanding.isPositive()) throw new Error("Lot balances do not reconcile with the counted branch stock.");
          await tx.inventoryLotAllocation.createMany({
            data: allocations.map(item => ({ lotId: item.lotId, inventoryMovementId: movement.id, quantity: item.quantity })),
          });
        }
        await tx.inventoryBalance.upsert({
          where: { branchId_productId: { branchId: actor.branchId, productId: line.productId } },
          create: { branchId: actor.branchId, productId: line.productId, quantity: line.countedQuantity! },
          update: { quantity: line.countedQuantity! },
        });
        await tx.auditEvent.create({
          data: {
            organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
            action: "inventory.count.variance.applied", entityType: "InventoryMovement", entityId: movement.id,
            metadata: { sessionId: session.id, reference: session.reference, productId: line.productId, expected: line.expectedQuantity.toString(), counted: line.countedQuantity!.toString(), variance: variance.toString() },
          },
        });
      }
      const approved = await tx.inventoryCountSession.update({
        where: { id: session.id },
        data: { status: "APPROVED", approvedById: actor.userId, approvedAt: new Date() },
        select: { id: true, reference: true, status: true, approvedAt: true },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
          action: "inventory.count.approved", entityType: "InventoryCountSession", entityId: session.id,
          metadata: { reference: session.reference, lineCount: session.lines.length, varianceLineCount: session.lines.filter(line => !line.variance!.isZero()).length },
        },
      });
      return approved;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ session: { ...result, approvedAt: result.approvedAt?.toISOString() ?? null } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && /not found|Only a submitted|incomplete counts|Stock changed|Lot stock changed|Lot balances/i.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: /not found/.test(error.message) ? 404 : 409 });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Inventory changed concurrently. Retry the approval." }, { status: 409 });
    return NextResponse.json({ error: "Unable to approve stocktake session" }, { status: 500 });
  }
}
