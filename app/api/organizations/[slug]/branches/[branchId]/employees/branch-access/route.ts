import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { OrganizationContextError, requireOrganizationBranchContext } from "@/lib/auth/organization-context";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  const { slug, branchId } = await params;
  const rawPage = request.nextUrl.searchParams.get("page") ?? "1";
  const page = /^\\d{1,6}$/.test(rawPage) ? Number(rawPage) : 0;
  const search = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return NextResponse.json({ error: "Page must be a positive whole number." }, { status: 400 });
  }

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "employees.invite")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const now = new Date();
    const where = {
      organizationId: actor.organizationId,
      status: "ACTIVE" as const,
      startsAt: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      user: {
        status: "ACTIVE" as const,
        ...(search ? { OR: [
          { displayName: { contains: search, mode: "insensitive" as const } },
          { email: { contains: search, mode: "insensitive" as const } },
        ] } : {}),
      },
      branches: { none: { branchId: actor.branchId } },
    };
    const [memberships, total] = await Promise.all([
      prisma.membership.findMany({
        where,
        orderBy: [{ user: { displayName: "asc" } }, { id: "asc" }],
        skip: (page - 1) * 50,
        take: 50,
        select: {
          id: true,
          user: { select: { displayName: true, email: true } },
          branches: { where: { branch: { status: "ACTIVE" } }, select: { branchId: true } },
          roles: {
            where: { role: { organizationId: actor.organizationId } },
            select: { role: { select: { name: true } } },
          },
        },
      }),
      prisma.membership.count({ where }),
    ]);
    return NextResponse.json({
      memberships: memberships.map((membership) => ({
        membershipId: membership.id,
        displayName: membership.user.displayName,
        email: membership.user.email,
        otherBranchCount: membership.branches.length,
        roles: membership.roles.map(({ role }) => role.name),
      })),
      page,
      pageSize: 50,
      total,
      hasMore: page * 50 < total,
    });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to load employees without access to this branch" }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  if (!isSameRequestOrigin(request)) {
    return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  }
  const { slug, branchId } = await params;
  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  if (!body || typeof body !== "object" || typeof (body as Record<string, unknown>).membershipId !== "string") {
    return NextResponse.json({ error: "An employee membership is required" }, { status: 400 });
  }
  const membershipId = (body as { membershipId: string }).membershipId;

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "employees.invite")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const now = new Date();
    const membership = await prisma.membership.findFirst({
      where: {
        id: membershipId,
        organizationId: actor.organizationId,
        status: "ACTIVE",
        startsAt: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        user: { status: "ACTIVE" },
      },
      select: { id: true, userId: true },
    });
    if (!membership) return NextResponse.json({ error: "Active employee membership not found in this organization" }, { status: 404 });

    const result = await prisma.$transaction(async (tx) => {
      const created = await tx.membershipBranch.createMany({
        data: [{ membershipId: membership.id, branchId: actor.branchId }],
        skipDuplicates: true,
      });
      if (created.count === 1) {
        await tx.auditEvent.create({
          data: {
            organizationId: actor.organizationId,
            branchId: actor.branchId,
            actorUserId: actor.userId,
            action: "employee.branch_access.granted",
            entityType: "Membership",
            entityId: membership.id,
            metadata: { branchId: actor.branchId, employeeUserId: membership.userId },
          },
        });
      }
      return created.count === 1;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ assigned: result, membershipId: membership.id }, { status: result ? 201 : 200 });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to grant branch access" }, { status: 500 });
  }
}
