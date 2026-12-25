import { NextRequest, NextResponse } from "next/server";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; branchId: string }> }) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "inventory.transfer")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const branchScope = actor.isPlatformAdmin
      ? undefined
      : await prisma.membership.findFirst({
          where: { id: actor.membershipId ?? undefined, organizationId: actor.organizationId, userId: actor.userId, status: "ACTIVE", startsAt: { lte: new Date() }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
          select: { branches: { select: { branchId: true } } },
        });
    if (!actor.isPlatformAdmin && !branchScope) {
      return NextResponse.json({ error: "Active branch access is required" }, { status: 403 });
    }
    const branchIds = actor.isPlatformAdmin ? undefined : branchScope!.branches.map(item => item.branchId);
    const warehouses = await prisma.warehouse.findMany({
      where: {
        organizationId: actor.organizationId,
        status: "ACTIVE",
        branch: { status: "ACTIVE" },
        ...(branchIds ? { branchId: { in: branchIds } } : {}),
      },
      orderBy: [{ branch: { name: "asc" } }, { name: "asc" }],
      select: {
        id: true,
        branchId: true,
        code: true,
        name: true,
        branch: { select: { name: true, code: true } },
      },
    });
    return NextResponse.json({ warehouses });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to load accessible destination warehouses" }, { status: 500 });
  }
}
