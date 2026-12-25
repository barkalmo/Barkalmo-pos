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

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; countId: string }> }) {
  const { slug, branchId, countId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.read")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const session = await prisma.inventoryCountSession.findFirst({
      where: { id: countId, organizationId: actor.organizationId, branchId: actor.branchId },
      include: { lines: { include: { product: { select: { id: true, name: true, sku: true, unitOfMeasure: true, quantityScale: true } } }, orderBy: { product: { name: "asc" } } }, createdBy: { select: { displayName: true } } },
    });
    if (!session) return NextResponse.json({ error: "Stocktake session not found" }, { status: 404 });
    return NextResponse.json({ session: {
      id: session.id, reference: session.reference, status: session.status, note: session.note,
      createdAt: session.createdAt.toISOString(), createdBy: session.createdBy.displayName,
      lines: session.lines.map(line => ({ id: line.id, product: line.product, expectedQuantity: line.expectedQuantity.toString(), countedQuantity: line.countedQuantity?.toString() ?? null, variance: line.variance?.toString() ?? null, note: line.note })),
    } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load stocktake session" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; countId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, countId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const lineId = typeof payload.lineId === "string" ? payload.lineId : "";
  const counted = typeof payload.countedQuantity === "string" ? payload.countedQuantity : "";
  const note = typeof payload.note === "string" ? payload.note.trim() : "";
  if (!lineId || !/^\d{1,15}(?:\.\d{1,3})?$/.test(counted) || note.length > 300) return NextResponse.json({ error: "Provide a valid line, non-negative counted quantity and note." }, { status: 400 });
  const countedValue = new Prisma.Decimal(counted);
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.count.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const updated = await prisma.$transaction(async tx => {
      const session = await tx.inventoryCountSession.findFirst({ where: { id: countId, organizationId: actor.organizationId, branchId: actor.branchId }, select: { id: true, status: true } });
      if (!session) throw new Error("Stocktake session not found");
      if (session.status !== "COUNTING") throw new Error("Only an active stocktake can be edited.");
      const line = await tx.inventoryCountLine.findFirst({ where: { id: lineId, organizationId: actor.organizationId, sessionId: session.id }, include: { product: { select: { quantityScale: true } } } });
      if (!line) throw new Error("Stocktake line not found");
      if (countedValue.decimalPlaces() > line.product.quantityScale) throw new Error("Counted quantity exceeds the product's configured precision.");
      const variance = countedValue.minus(line.expectedQuantity);
      return tx.inventoryCountLine.update({ where: { id: line.id }, data: { countedQuantity: countedValue, variance, note: note || null }, select: { id: true, countedQuantity: true, variance: true } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ line: { id: updated.id, countedQuantity: updated.countedQuantity?.toString(), variance: updated.variance?.toString() } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && /not found|Only an active|precision/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: /not found/.test(error.message) ? 404 : 409 });
    return NextResponse.json({ error: "Unable to save stocktake count" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; countId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, countId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.count.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const submitted = await prisma.$transaction(async tx => {
      const session = await tx.inventoryCountSession.findFirst({ where: { id: countId, organizationId: actor.organizationId, branchId: actor.branchId }, select: { id: true, status: true } });
      if (!session) throw new Error("Stocktake session not found");
      if (session.status !== "COUNTING") throw new Error("Only an active stocktake can be submitted.");
      const missing = await tx.inventoryCountLine.count({ where: { organizationId: actor.organizationId, sessionId: session.id, countedQuantity: null } });
      if (missing) throw new Error("Every stocktake line must have a physical count before submission.");
      return tx.inventoryCountSession.update({ where: { id: session.id }, data: { status: "SUBMITTED", submittedAt: new Date() }, select: { id: true, reference: true, status: true, submittedAt: true } });
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ session: { ...submitted, submittedAt: submitted.submittedAt?.toISOString() ?? null } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && /not found|Only an active|Every stocktake/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: /not found/.test(error.message) ? 404 : 409 });
    return NextResponse.json({ error: "Unable to submit stocktake session" }, { status: 500 });
  }
}
