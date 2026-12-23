import "server-only";

import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 8;
const BLOCK_MS = 15 * 60 * 1000;

export function loginAttemptKey(normalizedEmail: string): string {
  return createHash("sha256").update(normalizedEmail).digest("hex");
}

export async function isLoginBlocked(emailHash: string): Promise<boolean> {
  const attempt = await prisma.authAttempt.findUnique({
    where: { emailHash },
    select: { blockedUntil: true },
  });
  return Boolean(attempt?.blockedUntil && attempt.blockedUntil > new Date());
}

/** Atomically increments failed attempts in PostgreSQL. */
export async function recordFailedLogin(emailHash: string): Promise<void> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - WINDOW_MS);
  const blockedUntil = new Date(now.getTime() + BLOCK_MS);

  await prisma.$executeRaw`
    INSERT INTO "AuthAttempt"
      ("emailHash", "failures", "windowStartedAt", "blockedUntil", "updatedAt")
    VALUES
      (${emailHash}, 1, ${now}, NULL, ${now})
    ON CONFLICT ("emailHash") DO UPDATE SET
      "failures" = CASE
        WHEN "AuthAttempt"."windowStartedAt" < ${cutoff} THEN 1
        ELSE "AuthAttempt"."failures" + 1
      END,
      "windowStartedAt" = CASE
        WHEN "AuthAttempt"."windowStartedAt" < ${cutoff} THEN ${now}
        ELSE "AuthAttempt"."windowStartedAt"
      END,
      "blockedUntil" = CASE
        WHEN "AuthAttempt"."windowStartedAt" < ${cutoff} THEN NULL
        WHEN "AuthAttempt"."failures" + 1 >= ${MAX_FAILURES} THEN ${blockedUntil}
        ELSE "AuthAttempt"."blockedUntil"
      END,
      "updatedAt" = ${now}
  `;
}

export async function clearFailedLogins(emailHash: string): Promise<void> {
  await prisma.authAttempt.deleteMany({ where: { emailHash } });
}
