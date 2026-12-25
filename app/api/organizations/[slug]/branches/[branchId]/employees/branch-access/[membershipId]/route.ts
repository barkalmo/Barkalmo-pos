import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string; membershipId: string }> },
) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  }
  const { slug, branchId, membershipId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "employees.invite")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    if (actor.membershipId && actor.membershipId === membershipId) {
      return NextResponse.json({ error: "You cannot remove your own access from the current branch." }, { status: 409 });
    }

    const result = await prisma.$transaction(async (tx) => {
      const membership = await tx.membership.findFirst({
        where: {
          id: membershipId,
          organizationId: actor.organizationId,
          status: "ACTIVE",
          branches: { some: { branchId: actor.branchId } },
        },
        select: { id: true, userId: true },
      });
      if (!membership) return { status: "NOT_FOUND" as const };

      const openShifts = await tx.cashierShift.count({
        where: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          cashierUserId: membership.userId,
          status: "OPEN",
        },
      });
      if (openShifts > 0) return { status: "OPEN_SHIFT" as const };

      const removed = await tx.membershipBranch.deleteMany({
        where: { membershipId: membership.id, branchId: actor.branchId },
      });
      if (removed.count !== 1) return { status: "NOT_FOUND" as const };

      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          actorUserId: actor.userId,
          action: "employee.branch_access.revoked",
          entityType: "Membership",
          entityId: membership.id,
          metadata: { branchId: actor.branchId, employeeUserId: membership.userId },
        },
      });
      return { status: "REMOVED" as const };
    }, { isolationLevel: "Serializable" });

    if (result.status === "NOT_FOUND") {
      return NextResponse.json({ error: "Employee does not have access to this branch." }, { status: 404 });
    }
    if (result.status === "OPEN_SHIFT") {
      return NextResponse.json({ error: "Close this employee's open cashier shift before removing branch access." }, { status: 409 });
    }
    return NextResponse.json({ removed: true, membershipId });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to revoke branch access" }, { status: 500 });
  }
}
