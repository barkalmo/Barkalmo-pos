import { NextRequest, NextResponse } from "next/server";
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
    const sessions = await prisma.inventoryCountSession.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId },
      orderBy: { createdAt: "desc" }, take: 50,
      include: { createdBy: { select: { displayName: true } }, lines: { select: { id: true, countedQuantity: true, variance: true } } },
    });
    return NextResponse.json({ sessions: sessions.map(s => ({
      id: s.id, reference: s.reference, status: s.status, note: s.note,
      createdAt: s.createdAt.toISOString(), submittedAt: s.submittedAt?.toISOString() ?? null,
      approvedAt: s.approvedAt?.toISOString() ?? null, createdBy: s.createdBy.displayName,
      lineCount: s.lines.length, countedLineCount: s.lines.filter(l => l.countedQuantity !== null).length,
      varianceLineCount: s.lines.filter(l => l.variance !== null && !l.variance.isZero()).length,
    })) });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load stocktake sessions" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const note = typeof payload.note === "string" ? payload.note.trim() : "";
  const requestedReference = typeof payload.reference === "string" ? payload.reference.trim().toUpperCase() : "";
  if (note.length > 500 || (requestedReference && !/^[A-Z0-9][A-Z0-9._/-]{1,39}$/.test(requestedReference))) {
    return NextResponse.json({ error: "Check the stocktake reference and note." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.count.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const session = await prisma.$transaction(async tx => {
      const products = await tx.product.findMany({
        where: { organizationId: actor.organizationId, status: "ACTIVE", trackInventory: true },
        orderBy: { name: "asc" }, select: { id: true },
      });
      if (!products.length) throw new Error("No active inventory-tracked products are available for stocktaking.");
      const balances = await tx.inventoryBalance.findMany({
        where: { branchId: actor.branchId, productId: { in: products.map(p => p.id) } },
        select: { productId: true, quantity: true },
      });
      const quantities = new Map(balances.map(b => [b.productId, b.quantity]));
      const reference = requestedReference || `STK-${new Date().toISOString().slice(0,10).replace(/-/g,"")}-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
      return tx.inventoryCountSession.create({
        data: {
          organizationId: actor.organizationId, branchId: actor.branchId, reference,
          createdById: actor.userId, note: note || null,
          lines: { create: products.map(p => ({ organizationId: actor.organizationId, productId: p.id, expectedQuantity: quantities.get(p.id) ?? 0 })) },
        },
        select: { id: true, reference: true, status: true, createdAt: true, _count: { select: { lines: true } } },
      });
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ session: { ...session, createdAt: session.createdAt.toISOString(), lineCount: session._count.lines } }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && /No active|unique/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: "Unable to create stocktake session" }, { status: 500 });
  }
}
