import { NextRequest, NextResponse } from "next/server";
import { hasPermission } from "@/lib/domain/access-control";
import {
  OrganizationContextError,
  requireOrganizationBranchContext,
} from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    const canAssign = hasPermission(actor.permissions, "employees.roles.assign");
    const canInvite = hasPermission(actor.permissions, "employees.invite");
    if (!canAssign && !canInvite) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const roles = await prisma.role.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      select: {
        id: true, key: true, name: true, description: true, isDefault: true,
        permissions: { select: { permission: { select: { code: true, description: true } } } },
      },
    });
    return NextResponse.json({
      roles: roles.map((role) => ({
        id: role.id, key: role.key, name: role.name,
        description: role.description, isDefault: role.isDefault,
        permissions: role.permissions.map(({ permission }) => permission),
      })),
      capabilities: { canAssign, canInvite },
    });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to load organization roles" }, { status: 500 });
  }
}
