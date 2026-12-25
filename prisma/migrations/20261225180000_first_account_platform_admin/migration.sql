-- Bootstrap the earliest existing account as the single initial platform administrator.
-- This only runs when no platform-admin grant has ever been recorded; it does not
-- restore a deliberately revoked grant or elevate subsequent registrations.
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
WHERE NOT EXISTS (
  SELECT 1 FROM "PlatformAdminGrant"
)
ON CONFLICT ("userId") DO NOTHING;
