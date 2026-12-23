import { NextRequest, NextResponse } from "next/server";
import { hasPermission } from "@/lib/domain/access-control";
import {
  OrganizationContextError,
  requireOrganizationBranchContext,
} from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

function originIsAllowed(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === request.nextUrl.origin;
  } catch {
    return false;
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string; membershipId: string; roleId: string }> },
) {
  if (!originIsAllowed(request)) {
    return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  }

  const { slug, branchId, membershipId, roleId } = await params;

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "employees.roles.assign")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    const membership = await prisma.membership.findFirst({
      where: {
        id: membershipId,
        organizationId: actor.organizationId,
        status: "ACTIVE",
        branches: { some: { branchId: actor.branchId } },
      },
      select: { id: true },
    });
    const role = await prisma.role.findFirst({
      where: { id: roleId, organizationId: actor.organizationId },
      select: { id: true, key: true },
    });

    if (!membership || !role) {
      return NextResponse.json({ error: "Employee or role not found in this organization and branch" }, { status: 404 });
    }

    await prisma.$transaction(async (tx) => {
      await tx.membershipRole.deleteMany({
        where: { membershipId: membership.id, roleId: role.id },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          actorUserId: actor.userId,
          action: "employee.role.removed",
          entityType: "Membership",
          entityId: membership.id,
          metadata: { roleId: role.id, roleKey: role.key },
        },
      });
    });

    return NextResponse.json({ removed: true, membershipId: membership.id, roleId: role.id });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to remove employee role" }, { status: 500 });
  }
}
