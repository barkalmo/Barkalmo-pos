/**
 * Pure authorization policy helpers.
 *
 * These helpers do not authenticate a user or load a session. Callers must
 * obtain grants and branch assignments from a trusted server-side session
 * before using them to authorize an operation.
 */

export type PermissionGrant = string;

export function hasPermission(
  grants: readonly PermissionGrant[],
  required: PermissionGrant,
): boolean {
  if (grants.includes("*") || grants.includes(required)) return true;

  const segments = required.split(".");
  for (let index = segments.length - 1; index > 0; index -= 1) {
    const wildcard = [...segments.slice(0, index), "*"].join(".");
    if (grants.includes(wildcard)) return true;
  }
  return false;
}

export function canAccessBranch(
  assignedBranchIds: readonly string[],
  requestedBranchId: string,
): boolean {
  return assignedBranchIds.includes(requestedBranchId);
}

export function assertOrganizationScope(
  sessionOrganizationId: string | null | undefined,
  requestedOrganizationId: string,
): void {
  if (!sessionOrganizationId || sessionOrganizationId !== requestedOrganizationId) {
    throw new Error("Organization scope denied");
  }
}
