import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/auth/session";
import { hasActivePlatformAdminGrant } from "@/lib/auth/platform-admin";
import { hasPermission } from "@/lib/domain/access-control";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

async function getActor(slug: string) {
  const session = await getCurrentSession();
  if (!session) return { error: NextResponse.json({ error: "Authentication required" }, { status: 401 }) };
  const organization = await prisma.organization.findFirst({
    where: { slug, status: "ACTIVE" },
    select: { id: true, slug: true },
  });
  if (!organization) return { error: NextResponse.json({ error: "Organisation not found" }, { status: 404 }) };
  const platformAdmin = await hasActivePlatformAdminGrant(session.user.id);
  const now = new Date();
  const membership = platformAdmin ? null : await prisma.membership.findFirst({
    where: {
      organizationId: organization.id, userId: session.user.id, status: "ACTIVE",
      startsAt: { lte: now }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    include: {
      branches: { select: { branchId: true } },
      roles: {
        include: {
          role: {
            include: {
              permissions: {
                include: { permission: { select: { code: true } } },
              },
            },
          },
        },
      },
    },
  });
  if ((!membership && !platformAdmin) || membership?.roles.some(({ role }) => role.organizationId !== organization.id)) {
    return { error: NextResponse.json({ error: "Active organisation membership required" }, { status: 403 }) };
  }
  const permissions = platformAdmin ? ["*"] : (membership?.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.code)) ?? []);
  return { session, organization, membership, permissions };
}

function originAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host");
    const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || request.nextUrl.protocol.replace(/:$/, "");
    return !!host && new URL(origin).origin === `${proto}://${host}`;
  } catch { return false; }
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    const actor = await getActor(slug);
    if ("error" in actor) return actor.error;
    if (!hasPermission(actor.permissions, "branches.read") && !hasPermission(actor.permissions, "branches.manage")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const canReadAll = hasPermission(actor.permissions, "branches.read") || hasPermission(actor.permissions, "branches.manage");
    const branches = await prisma.branch.findMany({
      where: { organizationId: actor.organization.id, ...(canReadAll ? {} : { id: { in: actor.membership?.branches.map(({ branchId }) => branchId) ?? [] } }) },
      orderBy: [{ status: "asc" }, { name: "asc" }],
      select: { id: true, name: true, code: true, status: true, createdAt: true },
    });
    return NextResponse.json({ branches, canManage: hasPermission(actor.permissions, "branches.manage") });
  } catch {
    return NextResponse.json({ error: "Unable to load organisation branches" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Branch details are required" }, { status: 400 });
  const input = body as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const code = typeof input.code === "string" ? input.code.trim().toUpperCase() : "";
  if (name.length < 2 || name.length > 100 || !/^[A-Z0-9][A-Z0-9_-]{1,19}$/.test(code)) {
    return NextResponse.json({ error: "Enter a branch name (2–100 characters) and a code (2–20 letters, numbers, hyphens or underscores)." }, { status: 400 });
  }
  try {
    const actor = await getActor(slug);
    if ("error" in actor) return actor.error;
    if (!hasPermission(actor.permissions, "branches.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const branch = await prisma.$transaction(async (tx) => {
      const created = await tx.branch.create({
        data: { organizationId: actor.organization.id, name, code, status: "ACTIVE" },
        select: { id: true, name: true, code: true, status: true },
      });
      if (actor.membership) {
        await tx.membershipBranch.createMany({
          data: [{ membershipId: actor.membership.id, branchId: created.id }],
          skipDuplicates: true,
        });
      }
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organization.id, branchId: created.id, actorUserId: actor.session.user.id,
          action: "branch.created", entityType: "Branch", entityId: created.id,
          metadata: { name, code },
        },
      });
      return created;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ branch }, { status: 201 });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "That branch code is already in use in this organisation." }, { status: 409 });
    }
    return NextResponse.json({ error: "Unable to create branch" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ error: "Request origin not allowed" }, { status: 403 });
  const { slug } = await params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON body is required" }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Branch details are required" }, { status: 400 });
  const input = body as Record<string, unknown>;
  const id = typeof input.id === "string" ? input.id : "";
  const hasName = Object.prototype.hasOwnProperty.call(input, "name");
  const hasStatus = Object.prototype.hasOwnProperty.call(input, "status");
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const status = input.status;
  if (!id || (!hasName && !hasStatus) ||
      (hasName && (typeof input.name !== "string" || name.length < 2 || name.length > 100)) ||
      (hasStatus && status !== "ACTIVE" && status !== "INACTIVE")) {
    return NextResponse.json({ error: "Provide a branch ID and a valid name or branch status." }, { status: 400 });
  }
  try {
    const actor = await getActor(slug);
    if ("error" in actor) return actor.error;
    if (!hasPermission(actor.permissions, "branches.manage")) return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.branch.findFirst({
        where: { id, organizationId: actor.organization.id },
        select: { id: true, name: true, code: true, status: true },
      });
      if (!existing) return { kind: "not-found" as const };

      if (hasStatus && status === "INACTIVE" && existing.status !== "INACTIVE") {
        const openShifts = await tx.cashierShift.count({
          where: { organizationId: actor.organization.id, branchId: existing.id, status: "OPEN" },
        });
        if (openShifts > 0) return { kind: "open-shifts" as const, count: openShifts };
      }

      const updated = await tx.branch.update({
        where: { id: existing.id },
        data: {
          ...(hasName ? { name } : {}),
          ...(hasStatus ? { status: status as "ACTIVE" | "INACTIVE" } : {}),
        },
        select: { id: true, name: true, code: true, status: true },
      });
      const metadata: Record<string, string> = {};
      if (hasName && existing.name !== name) {
        metadata.previousName = existing.name;
        metadata.name = name;
      }
      if (hasStatus && existing.status !== status) {
        metadata.previousStatus = existing.status;
        metadata.status = status as string;
      }
      if (Object.keys(metadata).length > 0) {
        await tx.auditEvent.create({
          data: {
            organizationId: actor.organization.id, branchId: updated.id, actorUserId: actor.session.user.id,
            action: hasStatus && !hasName ? "branch.status_changed" : "branch.updated",
            entityType: "Branch", entityId: updated.id, metadata,
          },
        });
      }
      return { kind: "success" as const, branch: updated };
    }, { isolationLevel: "Serializable" });
    if (result.kind === "not-found") return NextResponse.json({ error: "Branch not found in this organisation." }, { status: 404 });
    if (result.kind === "open-shifts") return NextResponse.json({
      error: `This branch has ${result.count} open cashier shift(s). Close them before deactivating the branch.`,
    }, { status: 409 });
    return NextResponse.json({ branch: result.branch });
  } catch {
    return NextResponse.json({ error: "Unable to update branch" }, { status: 500 });
  }
}
