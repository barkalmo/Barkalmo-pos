import "server-only";

import { prisma } from "@/lib/prisma";
import { getCurrentSession } from "@/lib/auth/session";
import { hasActivePlatformAdminGrant } from "@/lib/auth/platform-admin";

export class OrganizationContextError extends Error {
  constructor(
    message: string,
    public readonly status: 401 | 403 | 404,
  ) {
    super(message);
    this.name = "OrganizationContextError";
  }
}

export async function requireOrganizationBranchContext(
  organizationSlug: string,
  branchId: string,
) {
  const session = await getCurrentSession();
  if (!session) {
    throw new OrganizationContextError("Authentication required", 401);
  }

  const organization = await prisma.organization.findFirst({
    where: { slug: organizationSlug, status: "ACTIVE" },
    select: { id: true, slug: true, name: true },
  });
  if (!organization) {
    throw new OrganizationContextError("Organization not found", 404);
  }

  const platformAdmin = await hasActivePlatformAdminGrant(session.user.id);
  const now = new Date();
  const membership = platformAdmin ? null : await prisma.membership.findFirst({
    where: {
      organizationId: organization.id,
      userId: session.user.id,
      status: "ACTIVE",
      startsAt: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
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

  if (!membership && !platformAdmin) {
    throw new OrganizationContextError("Active organization membership required", 403);
  }

  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      organizationId: organization.id,
      status: "ACTIVE",
    },
    select: { id: true, name: true, code: true },
  });
  if (!branch) {
    throw new OrganizationContextError("Branch not found", 404);
  }

  if (!platformAdmin && !membership!.branches.some((assignment) => assignment.branchId === branch.id)) {
    throw new OrganizationContextError("Branch access denied", 403);
  }

  if (membership && membership.roles.some((assignment) => assignment.role.organizationId !== organization.id)) {
    throw new OrganizationContextError("Invalid role assignment", 403);
  }

  const permissions = platformAdmin ? ["*"] : (membership?.roles.flatMap((assignment) =>
    assignment.role.permissions.map((grant) => grant.permission.code),
  ) ?? []);

  return {
    userId: session.user.id,
    organizationId: organization.id,
    organizationSlug: organization.slug,
    membershipId: membership?.id ?? null,
    isPlatformAdmin: platformAdmin,
    branchId: branch.id,
    branchName: branch.name,
    permissions,
  };
}
