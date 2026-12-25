import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string; requestId: string }> }) {
  if (!isSameRequestOrigin(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug, branchId, requestId } = await params;
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  const status = body.status;
  const reviewNote = typeof body.reviewNote === "string" ? body.reviewNote.trim() : "";
  if ((status !== "APPROVED" && status !== "REJECTED") || reviewNote.length > 500) {
    return NextResponse.json({ error: "Choose APPROVED or REJECTED and provide an optional note of at most 500 characters." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "leave.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const updated = await prisma.$transaction(async tx => {
      const existing = await tx.leaveRequest.findFirst({ where: { id: requestId, organizationId: actor.organizationId, branchId: actor.branchId } });
      if (!existing) throw new Error("LEAVE_NOT_FOUND");
      if (existing.status !== "PENDING") throw new Error("LEAVE_ALREADY_REVIEWED");
      const item = await tx.leaveRequest.update({ where: { id: existing.id }, data: {
        status, reviewedById: actor.userId, reviewedAt: new Date(), reviewNote: reviewNote || null,
      } });
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, branchId: actor.branchId, actorUserId: actor.userId,
        action: status === "APPROVED" ? "leave.request.approved" : "leave.request.rejected",
        entityType: "LeaveRequest", entityId: item.id,
        metadata: { membershipId: item.membershipId, reviewNote: reviewNote || null },
      } });
      return item;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ request: updated });
  } catch (error) {
    if (error instanceof OrganizationContextError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.message === "LEAVE_NOT_FOUND") return NextResponse.json({ error: "Leave request not found" }, { status: 404 });
    if (error instanceof Error && error.message === "LEAVE_ALREADY_REVIEWED") return NextResponse.json({ error: "Only pending leave requests can be reviewed" }, { status: 409 });
    return NextResponse.json({ error: "Unable to review leave request" }, { status: 500 });
  }
}
