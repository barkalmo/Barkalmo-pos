import "server-only";

import { getCurrentSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";

export class PlatformAdminError extends Error {
  constructor(message: string, public readonly status: 401 | 403) {
    super(message);
    this.name = "PlatformAdminError";
  }
}

export async function hasActivePlatformAdminGrant(userId: string): Promise<boolean> {
  const grant = await prisma.platformAdminGrant.findFirst({
    where: { userId, revokedAt: null },
    select: { id: true },
  });
  return Boolean(grant);
}

export async function requirePlatformAdmin() {
  const session = await getCurrentSession();
  if (!session) throw new PlatformAdminError("Authentication required", 401);
  if (!(await hasActivePlatformAdminGrant(session.user.id))) {
    throw new PlatformAdminError("Platform administrator access required", 403);
  }
  return { userId: session.user.id, email: session.user.email, displayName: session.user.displayName };
}
