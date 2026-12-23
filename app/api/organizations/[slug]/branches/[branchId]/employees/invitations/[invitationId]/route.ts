import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/domain/access-control";
import {
  OrganizationContextError,
  requireOrganizationBranchContext,
} from "@/lib/auth/organization-context";

export const runtime = "nodejs";

function originIsAllowed(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; }
  catch { return false; }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string; invitationId: string }> },
) {
  if (!originIsAllowed(request)) {
    return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  }
  const { slug, branchId, invitationId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "employees.invite")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const result = await prisma.$transaction(async (tx) => {
      const invitation = await tx.employeeInvitation.findFirst({
        where: {
          id: invitationId,
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          acceptedAt: null,
          revokedAt: null,
        },
        select: { id: true, email: true },
      });
      if (!invitation) return null;
      await tx.employeeInvitation.update({
        where: { id: invitation.id },
        data: { revokedAt: new Date() },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          actorUserId: actor.userId,
          action: "employee.invitation.revoked",
          entityType: "EmployeeInvitation",
          entityId: invitation.id,
          metadata: { email: invitation.email },
        },
      });
      return { id: invitation.id };
    });
    if (!result) return NextResponse.json({ error: "Pending invitation not found" }, { status: 404 });
    return NextResponse.json({ revoked: true, invitationId: result.id });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to revoke invitation" }, { status: 500 });
  }
}
