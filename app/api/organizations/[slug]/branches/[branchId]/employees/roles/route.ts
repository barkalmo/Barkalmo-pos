import { NextRequest, NextResponse } from "next/server";
import { isSameRequestOrigin } from "@/lib/security/request-origin";
import { hasPermission } from "@/lib/domain/access-control";
import {
  OrganizationContextError,
  requireOrganizationBranchContext,
} from "@/lib/auth/organization-context";
import { prisma } from "@/lib/prisma";
import { PERMISSION_CATALOG } from "@/lib/domain/permission-catalog";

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
      capabilities: { canAssign, canInvite, canManage: hasPermission(actor.permissions, "roles.manage") },
      permissionCatalogue: PERMISSION_CATALOG.map(([code, description]) => ({ code, description })),
    });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to load organization roles" }, { status: 500 });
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
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Role details are required" }, { status: 400 });
  }
  const payload = body as Record<string, unknown>;
  const name = typeof payload.name === "string" ? payload.name.trim() : "";
  const description = typeof payload.description === "string" ? payload.description.trim() : "";
  const permissionCodes = payload.permissionCodes;
  if (name.length < 2 || name.length > 80 || description.length > 240 ||
      !Array.isArray(permissionCodes) || permissionCodes.length < 1 || permissionCodes.length > PERMISSION_CATALOG.length ||
      permissionCodes.some((code) => typeof code !== "string")) {
    return NextResponse.json({ error: "Provide a role name, optional description and at least one valid permission." }, { status: 400 });
  }
  const uniqueCodes = [...new Set(permissionCodes as string[])];
  const catalogue = new Map<string, string>(PERMISSION_CATALOG);
  if (uniqueCodes.some((code) => !catalogue.has(code))) {
    return NextResponse.json({ error: "One or more selected permissions are not available." }, { status: 400 });
  }
  const baseKey = name.normalize("NFKD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  if (baseKey.length < 2 || baseKey === "owner") {
    return NextResponse.json({ error: "Choose a different role name." }, { status: 400 });
  }
  try {
    const actor = await requireOrganizationBranchContext(slug, branchId);
    if (!hasPermission(actor.permissions, "roles.manage")) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }
    const role = await prisma.$transaction(async (tx) => {
      const existing = await tx.role.findUnique({
        where: { organizationId_key: { organizationId: actor.organizationId, key: baseKey } },
        select: { id: true },
      });
      if (existing) throw new Error("ROLE_KEY_TAKEN");
      const permissions = await Promise.all(uniqueCodes.map((code) => tx.permission.upsert({
        where: { code },
        create: { code, description: catalogue.get(code)! },
        update: { description: catalogue.get(code)! },
        select: { id: true, code: true, description: true },
      })));
      const created = await tx.role.create({
        data: {
          organizationId: actor.organizationId,
          key: baseKey,
          name,
          description: description || null,
          isDefault: false,
          permissions: { create: permissions.map((permission) => ({ permissionId: permission.id })) },
        },
        select: {
          id: true, key: true, name: true, description: true, isDefault: true,
          permissions: { select: { permission: { select: { code: true, description: true } } } },
        },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: actor.organizationId,
          branchId: actor.branchId,
          actorUserId: actor.userId,
          action: "organization.role.created",
          entityType: "Role",
          entityId: created.id,
          metadata: { roleKey: created.key, permissionCodes: uniqueCodes },
        },
      });
      return created;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ role: {
      ...role, permissions: role.permissions.map(({ permission }) => permission),
    } }, { status: 201 });
  } catch (error) {
    if (error instanceof OrganizationContextError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof Error && error.message === "ROLE_KEY_TAKEN") {
      return NextResponse.json({ error: "A role with that name already exists. Choose a different name." }, { status: 409 });
    }
    return NextResponse.json({ error: "Unable to create organization role" }, { status: 500 });
  }
}
