import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/domain/access-control";
import {
  OrganizationContextError,
  requireOrganizationBranchContext,
} from "@/lib/auth/organization-context";

export const runtime = "nodejs";
const INVITATION_TTL_HOURS = 48;

function originIsAllowed(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === request.nextUrl.origin; }
  catch { return false; }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; branchId: string }> },
) {
  const { slug, branchId } = await params;
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "employees.invite")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const invitations = await prisma.employeeInvitation.findMany({
      where: { organizationId: actor.organizationId, branchId: actor.branchId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true, email: true, displayName: true, createdAt: true,
        expiresAt: true, acceptedAt: true, revokedAt: true,
        roles: { select: { role: { select: { id: true, key: true, name: true } } } },
      },
    });
    const now = Date.now();
    return NextResponse.json({
      invitations: invitations.map((item) => ({
        id: item.id, email: item.email, displayName: item.displayName,
        createdAt: item.createdAt.toISOString(), expiresAt: item.expiresAt.toISOString(),
        acceptedAt: item.acceptedAt?.toISOString() ?? null,
        revokedAt: item.revokedAt?.toISOString() ?? null,
        status: item.acceptedAt ? "accepted" : item.revokedAt ? "revoked" : item.expiresAt.getTime() <= now ? "expired" : "pending",
        roles: item.roles.map(({ role }) => role),
      })),
    });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to load employee invitations" }, { status: 500 });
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
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invitation details are required" }, { status: 400 });
  }
  const payload = body as Record<string, unknown>;
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const displayName = typeof payload.displayName === "string" ? payload.displayName.trim() : "";
  const roleIds = Array.isArray(payload.roleIds) ? payload.roleIds : [];

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return NextResponse.json({ error: "A valid employee email is required" }, { status: 400 });
  }
  if (!displayName || displayName.length > 120) {
    return NextResponse.json({ error: "Employee name must be between 1 and 120 characters" }, { status: 400 });
  }
  if (roleIds.length < 1 || roleIds.length > 10 || roleIds.some((id) => typeof id !== "string" || id.length > 128)) {
    return NextResponse.json({ error: "Select between 1 and 10 valid organization roles" }, { status: 400 });
  }
  const uniqueRoleIds = [...new Set(roleIds as string[])];
  if (uniqueRoleIds.length !== roleIds.length) {
    return NextResponse.json({ error: "Duplicate roles are not allowed" }, { status: 400 });
  }

  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "employees.invite")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    const [existingUser, roles, pending] = await Promise.all([
      prisma.user.findUnique({ where: { email }, select: { id: true } }),
      prisma.role.findMany({
        where: { id: { in: uniqueRoleIds }, organizationId: actor.organizationId },
        select: { id: true, key: true },
      }),
      prisma.employeeInvitation.findFirst({
        where: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          email,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      }),
    ]);

    if (existingUser) {
      return NextResponse.json({ error: "An account already exists for this email. Ask the employee to sign in before granting organization access." }, { status: 409 });
    }
    if (roles.length !== uniqueRoleIds.length) {
      return NextResponse.json({ error: "One or more roles do not belong to this organization" }, { status: 400 });
    }
    if (pending) {
      return NextResponse.json({ error: "A pending invitation already exists for this employee at this branch" }, { status: 409 });
    }

    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 60 * 60 * 1000);

    const invitation = await prisma.$transaction(async (tx) => {
      const created = await tx.employeeInvitation.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          invitedById: actor.userId,
          email,
          displayName,
          tokenHash,
          expiresAt,
        },
        select: { id: true },
      });
      await tx.employeeInvitationRole.createMany({
        data: roles.map((role) => ({ invitationId: created.id, roleId: role.id })),
      });
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          actorUserId: actor.userId,
          action: "employee.invitation.created",
          entityType: "EmployeeInvitation",
          entityId: created.id,
          metadata: { email, roleKeys: roles.map((role) => role.key), expiresAt: expiresAt.toISOString() },
        },
      });
      return created;
    });

    const inviteUrl = new URL("/accept-invitation", request.nextUrl.origin);
    inviteUrl.searchParams.set("token", token);

    return NextResponse.json({
      invitationId: invitation.id,
      email,
      expiresAt: expiresAt.toISOString(),
      inviteUrl: inviteUrl.toString(),
      delivery: "manual",
    }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to create employee invitation" }, { status: 500 });
  }
}
