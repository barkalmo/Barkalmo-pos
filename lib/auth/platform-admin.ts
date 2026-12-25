import "server-only";

import { getCurrentSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";

export class PlatformAdminError extends Error {
  constructor(message: string, public readonly status: 401 | 403) {
    super(message);
    this.name = "PlatformAdminError";
  }
}

/**
 * One-time, fail-closed bootstrap for the earliest account.
 *
 * The deployment migration is the primary bootstrap mechanism. This guarded
 * fallback covers deployments where the migration runner reports no pending
 * migrations despite the bootstrap row being absent. It cannot elevate a
 * later account and will not recreate a grant after any grant record exists.
 */
async function bootstrapFirstAccountPlatformAdmin(userId: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "PlatformAdminGrant" ("id", "userId", "grantedAt", "revokedAt")
    SELECT
      'bootstrap-first-platform-admin',
      first_user."id",
      CURRENT_TIMESTAMP,
      NULL
    FROM (
      SELECT "id"
      FROM "User"
      ORDER BY "createdAt" ASC, "id" ASC
      LIMIT 1
    ) AS first_user
    WHERE first_user."id" = ${userId}
      AND NOT EXISTS (SELECT 1 FROM "PlatformAdminGrant")
    ON CONFLICT ("userId") DO NOTHING
  `;
}

export async function hasActivePlatformAdminGrant(userId: string): Promise<boolean> {
  let grant = await prisma.platformAdminGrant.findFirst({
    where: { userId, revokedAt: null },
    select: { id: true },
  });

  if (!grant) {
    await bootstrapFirstAccountPlatformAdmin(userId);
    grant = await prisma.platformAdminGrant.findFirst({
      where: { userId, revokedAt: null },
      select: { id: true },
    });
  }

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
