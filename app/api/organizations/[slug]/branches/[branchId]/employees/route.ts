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

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  const { slug, branchId } = await params;
  const rawPage = request.nextUrl.searchParams.get("page") ?? "1";
  const page = /^\d{1,6}$/.test(rawPage) ? Number(rawPage) : 0;
  const search = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return NextResponse.json({ error: "Page must be a positive whole number." }, { status: 400 });
  }
  const pageSize = 50;

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "employees.read")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    const where = {
      organizationId: actor.organizationId,
      status: "ACTIVE" as const,
      startsAt: { lte: new Date() },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      branches: { some: { branchId: actor.branchId } },
      ...(search ? { user: { OR: [
        { displayName: { contains: search, mode: "insensitive" as const } },
        { email: { contains: search, mode: "insensitive" as const } },
      ] } } : {}),
    };
    const [memberships, total] = await Promise.all([
      prisma.membership.findMany({
      where,
      orderBy: [{ user: { displayName: "asc" } }, { createdAt: "asc" }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        startsAt: true,
        expiresAt: true,
        user: { select: { id: true, email: true, displayName: true, status: true } },
        roles: {
          where: { role: { organizationId: actor.organizationId } },
          select: { role: { select: { id: true, key: true, name: true } } },
        },
      },
      }),
      prisma.membership.count({ where }),
    ]);

    return NextResponse.json({
      branchId: actor.branchId,
      page, pageSize, total, hasMore: page * pageSize < total,
      employees: memberships.map((membership) => ({
        membershipId: membership.id,
        user: membership.user,
        startsAt: membership.startsAt.toISOString(),
        expiresAt: membership.expiresAt?.toISOString() ?? null,
        roles: membership.roles.map((assignment) => assignment.role),
      })),
    });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to load employee roster" }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  if (!originIsAllowed(request)) {
    return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  }

  const { slug, branchId } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 });
  }

  if (
    !body ||
    typeof body !== "object" ||
    typeof (body as Record<string, unknown>).membershipId !== "string" ||
    typeof (body as Record<string, unknown>).roleId !== "string"
  ) {
    return NextResponse.json({ error: "Membership and role are required" }, { status: 400 });
  }

  const { membershipId, roleId } = body as { membershipId: string; roleId: string };

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "employees.roles.assign")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    const [membership, role] = await Promise.all([
      prisma.membership.findFirst({
        where: {
          id: membershipId,
          organizationId: actor.organizationId,
          status: "ACTIVE",
          branches: { some: { branchId: actor.branchId } },
        },
        select: { id: true, userId: true },
      }),
      prisma.role.findFirst({
        where: { id: roleId, organizationId: actor.organizationId },
        select: { id: true, key: true, name: true },
      }),
    ]);

    if (!membership || !role) {
      return NextResponse.json({ error: "Employee or role not found in this organization and branch" }, { status: 404 });
    }

    const assignment = await prisma.$transaction(async (tx) => {
      const existing = await tx.membershipRole.findUnique({
        where: { membershipId_roleId: { membershipId: membership.id, roleId: role.id } },
        select: { id: true },
      });
      if (!existing) {
        await tx.membershipRole.create({
          data: { membershipId: membership.id, roleId: role.id },
        });
      }
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          actorUserId: actor.userId,
          action: "employee.role.assigned",
          entityType: "Membership",
          entityId: membership.id,
          metadata: { roleId: role.id, roleKey: role.key },
        },
      });
      return { membershipId: membership.id, role };
    });

    return NextResponse.json({ assignment }, { status: 200 });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to assign employee role" }, { status: 500 });
  }
}
