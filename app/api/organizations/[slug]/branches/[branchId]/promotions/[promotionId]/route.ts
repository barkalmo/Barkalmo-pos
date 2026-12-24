import { NextRequest, NextResponse } from "next/server";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; promotionId: string }> }) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { if (new URL(origin).origin !== request.nextUrl.origin) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 }); }
    catch { return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 }); }
  }
  const { slug, branchId, promotionId } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Valid JSON is required" }, { status: 400 }); }
  if (!body || typeof body !== "object" || typeof (body as Record<string, unknown>).active !== "boolean") {
    return NextResponse.json({ error: "Choose whether this promotion is active." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "promotions.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const existing = await prisma.promotion.findFirst({ where: { id: promotionId, organizationId: actor.organizationId }, select: { id: true, active: true } });
    if (!existing) return NextResponse.json({ error: "Promotion not found." }, { status: 404 });
    const updated = await prisma.$transaction(async tx => {
      const saved = await tx.promotion.update({ where: { id: existing.id }, data: { active: (body as Record<string, unknown>).active as boolean } });
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: saved.active ? "promotion.activated" : "promotion.deactivated",
        entityType: "Promotion", entityId: saved.id, metadata: { code: saved.code, active: saved.active },
      } });
      return saved;
    });
    return NextResponse.json({ promotion: { id: updated.id, active: updated.active } });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to update promotion status." }, { status: 500 });
  }
}
