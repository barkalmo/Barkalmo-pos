import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; countId: string }> }) {
  const { slug, branchId, countId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const session = await prisma.warehouseCountSession.findFirst({
      where: { id: countId, organizationId: actor.organizationId, warehouse: { branchId: actor.branchId } },
      include: { warehouse: { select: { id: true, name: true, code: true } }, createdBy: { select: { displayName: true } }, lines: { orderBy: [{ product: { name: "asc" } }, { lotCode: "asc" }], include: { product: { select: { id: true, name: true, sku: true, quantityScale: true, unitOfMeasure: true } } } } },
    });
    if (!session) return NextResponse.json({ error: "Warehouse stocktake not found." }, { status: 404 });
    return NextResponse.json({ session: {
      id: session.id, reference: session.reference, status: session.status, note: session.note, warehouse: session.warehouse,
      createdBy: session.createdBy.displayName, createdAt: session.createdAt.toISOString(), submittedAt: session.submittedAt?.toISOString() ?? null, approvedAt: session.approvedAt?.toISOString() ?? null,
      lines: session.lines.map(l => ({ id: l.id, warehouseLotId: l.warehouseLotId, lotCode: l.lotCode, product: l.product, expectedQuantity: l.expectedQuantity.toString(), countedQuantity: l.countedQuantity?.toString() ?? null, variance: l.variance?.toString() ?? null, note: l.note })),
    } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load warehouse stocktake" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; countId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, countId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const action = payload.action;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.count.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async tx => {
      const session = await tx.warehouseCountSession.findFirst({ where: { id: countId, organizationId: actor.organizationId, warehouse: { branchId: actor.branchId } }, include: { lines: true } });
      if (!session) throw new Error("Warehouse stocktake not found.");
      if (session.status !== "COUNTING") throw new Error("Only an open warehouse stocktake can be edited.");
      if (action === "count") {
        if (!Array.isArray(payload.lines) || payload.lines.length < 1 || payload.lines.length > 1000) throw new Error("Provide one or more lot counts.");
        const submittedIds = new Set<string>();
        for (const item of payload.lines) {
          if (!item || typeof item !== "object") throw new Error("Invalid count line.");
          const line = item as Record<string, unknown>;
          const lineId = typeof line.lineId === "string" ? line.lineId : "";
          const quantityText = typeof line.countedQuantity === "string" ? line.countedQuantity : "";
          const note = typeof line.note === "string" ? line.note.trim() : "";
          if (!lineId || submittedIds.has(lineId) || !/^\d{1,15}(?:\.\d{1,3})?$/.test(quantityText) || note.length > 300) throw new Error("Each lot requires a valid non-negative counted quantity and optional short note.");
          submittedIds.add(lineId);
          const existing = session.lines.find(l => l.id === lineId);
          if (!existing) throw new Error("A count line does not belong to this stocktake.");
          const product = await tx.product.findFirst({ where: { id: existing.productId, organizationId: actor.organizationId }, select: { quantityScale: true } });
          const counted = new Prisma.Decimal(quantityText);
          if (!product || counted.decimalPlaces() > product.quantityScale) throw new Error("A counted quantity exceeds the product's configured precision.");
          await tx.warehouseCountLine.update({ where: { id: existing.id }, data: { countedQuantity: counted, variance: counted.minus(existing.expectedQuantity), note: note || null } });
        }
        return { status: "COUNTING" as const, updatedLines: submittedIds.size };
      }
      if (action === "submit") {
        if (session.lines.length === 0 || session.lines.some(l => l.countedQuantity === null || l.variance === null)) throw new Error("Enter a count for every lot before submitting.");
        const updated = await tx.warehouseCountSession.updateMany({ where: { id: session.id, status: "COUNTING" }, data: { status: "SUBMITTED", submittedAt: new Date() } });
        if (updated.count !== 1) throw new Error("Stocktake status changed. Refresh and retry.");
        await tx.auditEvent.create({ data: { organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId, action: "warehouse.count.submitted", entityType: "WarehouseCountSession", entityId: session.id, metadata: { reference: session.reference, lineCount: session.lines.length } } });
        return { status: "SUBMITTED" as const, updatedLines: 0 };
      }
      throw new Error("Unsupported stocktake action.");
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ result });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return NextResponse.json({ error: "Stocktake changed concurrently. Refresh and retry." }, { status: 409 });
    if (error instanceof Error && /not found|Only an open|valid|lot|precision|belong|every lot|Unsupported|status changed/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: /not found/.test(error.message) ? 404 : 409 });
    return NextResponse.json({ error: "Unable to update warehouse stocktake" }, { status: 500 });
  }
}
