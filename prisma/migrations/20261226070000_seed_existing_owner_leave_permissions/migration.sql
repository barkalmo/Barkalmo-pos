INSERT INTO "Permission" ("id","code","description","createdAt") VALUES
  ('perm-leave-read','leave.read','View branch employee leave requests',CURRENT_TIMESTAMP),
  ('perm-leave-manage','leave.manage','Create, approve and reject employee leave requests',CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO UPDATE SET "description"=EXCLUDED."description";

INSERT INTO "RolePermission" ("id","roleId","permissionId","createdAt")
SELECT 'grant-' || md5(r."id" || ':' || p."id"), r."id", p."id", CURRENT_TIMESTAMP
FROM "Role" r
JOIN "Permission" p ON p."code" IN ('leave.read','leave.manage')
WHERE r."key"='owner'
ON CONFLICT ("roleId","permissionId") DO NOTHING;
