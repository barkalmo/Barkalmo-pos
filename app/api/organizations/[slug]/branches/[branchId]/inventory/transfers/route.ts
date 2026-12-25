import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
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

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const membership = actor.membershipId ? await prisma.membership.findUnique({ where: { id: actor.membershipId }, include: { branches: { select: { branchId: true } } } }) : null;
    const assignedBranchIds = actor.isPlatformAdmin
      ? (await prisma.branch.findMany({ where: { organizationId: actor.organizationId, status: "ACTIVE" }, select: { id: true } })).map(item => item.id)
      : (membership?.branches.map(item => item.branchId) ?? []);
    const [branches, products, transfers] = await Promise.all([
      prisma.branch.findMany({ where: { organizationId: actor.organizationId, status: "ACTIVE", id: { in: assignedBranchIds.filter(id => id !== actor.branchId) } }, orderBy: { name: "asc" }, select: { id: true, name: true, code: true } }),
      prisma.product.findMany({ where: { organizationId: actor.organizationId, status: "ACTIVE", trackInventory: true }, orderBy: { name: "asc" }, select: { id: true, name: true, sku: true, quantityScale: true, unitOfMeasure: true } }),
      prisma.inventoryTransfer.findMany({
        where: { organizationId: actor.organizationId, OR: [{ sourceBranchId: actor.branchId }, { destinationBranchId: actor.branchId }] },
        orderBy: { completedAt: "desc" }, take: 50,
        include: { sourceBranch: { select: { name: true, code: true } }, destinationBranch: { select: { name: true, code: true } }, product: { select: { name: true, sku: true } }, actor: { select: { displayName: true } } },
      }),
    ]);
    const balances = await prisma.inventoryBalance.findMany({ where: { branchId: actor.branchId, productId: { in: products.map(p => p.id) } }, select: { productId: true, quantity: true } });
    const quantities = new Map(balances.map(b => [b.productId, b.quantity]));
    return NextResponse.json({
      branches, products: products.map(p => ({ ...p, quantity: quantities.get(p.id)?.toString() ?? "0" })),
      transfers: transfers.map(t => ({ id: t.id, reference: t.reference, quantity: t.quantity.toString(), note: t.note, completedAt: t.completedAt.toISOString(), sourceBranch: t.sourceBranch, destinationBranch: t.destinationBranch, product: t.product, actorName: t.actor.displayName, direction: t.sourceBranchId === actor.branchId ? "OUT" : "IN" })),
    });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load branch transfers" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const destinationBranchId = typeof payload.destinationBranchId === "string" ? payload.destinationBranchId : "";
  const productId = typeof payload.productId === "string" ? payload.productId : "";
  const quantityText = typeof payload.quantity === "string" ? payload.quantity : "";
  const note = typeof payload.note === "string" ? payload.note.trim() : "";
  const idempotencyKey = typeof payload.idempotencyKey === "string" ? payload.idempotencyKey.trim() : "";
  if (!destinationBranchId || destinationBranchId === branchId || !productId || !/^\d{1,15}(?:\.\d{1,3})?$/.test(quantityText) || !idempotencyKey || idempotencyKey.length > 128 || note.length > 500) {
    return NextResponse.json({ error: "Provide a destination branch, product, positive quantity, idempotency key and a note up to 500 characters." }, { status: 400 });
  }
  const quantity = new Prisma.Decimal(quantityText);
  if (!quantity.isPositive()) return NextResponse.json({ error: "Transfer quantity must be greater than zero." }, { status: 400 });
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.transfer")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      if (!actor.isPlatformAdmin) {
        if (!actor.membershipId) throw new Error("An active organisation membership is required.");
        const membership = await tx.membership.findUnique({ where: { id: actor.membershipId }, include: { branches: { select: { branchId: true } } } });
        if (!membership?.branches.some(b => b.branchId === destinationBranchId)) throw new Error("You must be assigned to both branches to transfer stock.");
      }
      const [source, destination, product] = await Promise.all([
        tx.branch.findFirst({ where: { id: actor.branchId, organizationId: actor.organizationId, status: "ACTIVE" }, select: { id: true } }),
        tx.branch.findFirst({ where: { id: destinationBranchId, organizationId: actor.organizationId, status: "ACTIVE" }, select: { id: true } }),
        tx.product.findFirst({ where: { id: productId, organizationId: actor.organizationId, status: "ACTIVE", trackInventory: true }, select: { id: true, quantityScale: true } }),
      ]);
      if (!source || !destination) throw new Error("Source or destination branch not found.");
      if (!product) throw new Error("Active inventory-tracked product not found.");
      if (quantity.decimalPlaces() > product.quantityScale) throw new Error("Transfer quantity exceeds the product's configured precision.");
      const prior = await tx.inventoryMovement.findFirst({ where: { organizationId: actor.organizationId, idempotencyKey: "transfer:" + idempotencyKey + ":out" } });
      if (prior) {
        if (prior.branchId !== actor.branchId || prior.productId !== productId || !prior.quantity.equals(quantity.negated())) throw new Error("Idempotency key was already used for a different transfer.");
        const priorTransfer = prior.referenceId ? await tx.inventoryTransfer.findUnique({ where: { id: prior.referenceId }, select: { id: true, reference: true, quantity: true, completedAt: true } }) : null;
        if (!priorTransfer) throw new Error("Previous transfer record is missing.");
        return { id: priorTransfer.id, reference: priorTransfer.reference, quantity: priorTransfer.quantity.toString(), completedAt: priorTransfer.completedAt.toISOString(), replay: true };
      }
      const now = new Date();
      const [balance, reservations, lots] = await Promise.all([
        tx.inventoryBalance.findUnique({ where: { branchId_productId: { branchId: actor.branchId, productId } }, select: { quantity: true } }),
        tx.onlineStockReservation.aggregate({ where: { organizationId: actor.organizationId, branchId: actor.branchId, productId, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, _sum: { quantity: true } }),
        tx.inventoryLot.findMany({
          where: { organizationId: actor.organizationId, branchId: actor.branchId, productId, remainingQuantity: { gt: 0 }, OR: [{ expiryDate: null }, { expiryDate: { gt: now } }] },
          orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }, { id: "asc" }],
        }),
      ]);
      const balanceQuantity = balance?.quantity ?? new Prisma.Decimal(0);
      const reserved = reservations._sum.quantity ?? new Prisma.Decimal(0);
      const lotAvailable = lots.reduce((sum, lot) => sum.plus(lot.remainingQuantity), new Prisma.Decimal(0));
      const available = Prisma.Decimal.min(balanceQuantity, Prisma.Decimal.max(lotAvailable.minus(reserved), new Prisma.Decimal(0)));
      if (quantity.gt(available)) throw new Error("Transfer exceeds unreserved, non-expired lot stock available at the source branch.");
      const reference = "TRF-" + new Date().toISOString().slice(0,10).replace(/-/g,"") + "-" + crypto.randomUUID().slice(0,8).toUpperCase();
      const transfer = await tx.inventoryTransfer.create({
        data: { organizationId: actor.organizationId, reference, sourceBranchId: actor.branchId, destinationBranchId, productId, quantity, note: note || null, actorUserId: actor.userId },
        select: { id: true, reference: true, quantity: true, completedAt: true },
      });
      const outbound = await tx.inventoryMovement.create({
        data: { organizationId: actor.organizationId, branchId: actor.branchId, productId, actorUserId: actor.userId, type: "TRANSFER_OUT", quantity: quantity.negated(), referenceType: "BRANCH_TRANSFER", referenceId: transfer.id, idempotencyKey: "transfer:" + idempotencyKey + ":out", note: "Transfer " + reference + " to branch " + destinationBranchId + (note ? ": " + note : "") },
        select: { id: true },
      });
      const inbound = await tx.inventoryMovement.create({
        data: { organizationId: actor.organizationId, branchId: destinationBranchId, productId, actorUserId: actor.userId, type: "TRANSFER_IN", quantity, referenceType: "BRANCH_TRANSFER", referenceId: transfer.id, idempotencyKey: "transfer:" + idempotencyKey + ":in", note: "Transfer " + reference + " from branch " + actor.branchId + (note ? ": " + note : "") },
        select: { id: true },
      });
      let outstanding = quantity;
      let index = 0;
      for (const sourceLot of lots) {
        if (!outstanding.isPositive()) break;
        const take = Prisma.Decimal.min(outstanding, sourceLot.remainingQuantity);
        const changed = await tx.inventoryLot.updateMany({ where: { id: sourceLot.id, remainingQuantity: { gte: take } }, data: { remainingQuantity: { decrement: take } } });
        if (changed.count !== 1) throw new Error("Source lot changed during transfer. Retry the operation.");
        await tx.inventoryLotAllocation.create({ data: { lotId: sourceLot.id, inventoryMovementId: outbound.id, quantity: take } });
        index += 1;
        const destinationLot = await tx.inventoryLot.create({
          data: {
            organizationId: actor.organizationId, branchId: destinationBranchId, productId,
            lotCode: "XFER-" + transfer.id.slice(-10) + "-" + index,
            sourceLotCode: sourceLot.sourceLotCode ?? sourceLot.lotCode,
            manufactureDate: sourceLot.manufactureDate, expiryDate: sourceLot.expiryDate,
            receivedQuantity: take, remainingQuantity: take, unitCost: sourceLot.unitCost,
          }, select: { id: true },
        });
        await tx.inventoryLotAllocation.create({ data: { lotId: destinationLot.id, inventoryMovementId: inbound.id, quantity: take } });
        outstanding = outstanding.minus(take);
      }
      if (outstanding.isPositive()) throw new Error("Source lot quantities do not reconcile with available stock.");
      const sourceChanged = await tx.inventoryBalance.updateMany({ where: { branchId: actor.branchId, productId, quantity: { gte: quantity } }, data: { quantity: { decrement: quantity } } });
      if (sourceChanged.count !== 1) throw new Error("Source branch stock changed during transfer.");
      await tx.inventoryBalance.upsert({
        where: { branchId_productId: { branchId: destinationBranchId, productId } },
        create: { branchId: destinationBranchId, productId, quantity },
        update: { quantity: { increment: quantity } },
      });
      await tx.auditEvent.createMany({ data: [
        { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "inventory.transfer.out", entityType: "InventoryTransfer", entityId: transfer.id, metadata: { reference, destinationBranchId, productId, quantity: quantity.toString() } },
        { organizationId: actor.organizationId, branchId: destinationBranchId, actorUserId: actor.userId, action: "inventory.transfer.in", entityType: "InventoryTransfer", entityId: transfer.id, metadata: { reference, sourceBranchId: actor.branchId, productId, quantity: quantity.toString() } },
      ] });
      return { ...transfer, quantity: transfer.quantity.toString(), completedAt: transfer.completedAt.toISOString(), replay: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ transfer: result }, { status: result.replay ? 200 : 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Inventory changed concurrently. Retry the transfer." }, { status: 409 });
    if (error instanceof Error && /must be assigned|not found|Permission denied|exceeds|precision|already used|changed during transfer|do not reconcile|stock changed/i.test(error.message)) {
      const status = /not found/.test(error.message) ? 404 : /Permission denied|assigned/.test(error.message) ? 403 : 409;
      return NextResponse.json({ error: error.message }, { status });
    }
    return NextResponse.json({ error: "Unable to complete branch transfer" }, { status: 500 });
  }
}
