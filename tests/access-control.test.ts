import assert from "node:assert/strict";
import test from "node:test";

import {
  assertOrganizationScope,
  canAccessBranch,
  hasPermission,
} from "../lib/domain/access-control.ts";

test("permission grants allow exact permissions", () => {
  assert.equal(hasPermission(["sales.create"], "sales.create"), true);
  assert.equal(hasPermission(["sales.read"], "sales.create"), false);
});

test("permission grants support global and scoped wildcards", () => {
  assert.equal(hasPermission(["*"], "sales.create"), true);
  assert.equal(hasPermission(["sales.*"], "sales.create"), true);
  assert.equal(hasPermission(["sales.*"], "inventory.read"), false);
  assert.equal(hasPermission(["organization.*"], "organization.members.read"), true);
});

test("permission matching does not broaden sibling namespaces", () => {
  assert.equal(hasPermission(["sales.*"], "salesforce.read"), false);
  assert.equal(hasPermission(["sales.read"], "sales.read.all"), false);
});

test("branch access is limited to explicit assignments", () => {
  assert.equal(canAccessBranch(["branch-a", "branch-b"], "branch-a"), true);
  assert.equal(canAccessBranch(["branch-a"], "branch-b"), false);
  assert.equal(canAccessBranch([], "branch-a"), false);
});

test("organization scope accepts only the matching authenticated organization", () => {
  assert.doesNotThrow(() => assertOrganizationScope("org-a", "org-a"));
  assert.throws(() => assertOrganizationScope("org-a", "org-b"), /Organization scope denied/);
  assert.throws(() => assertOrganizationScope(null, "org-a"), /Organization scope denied/);
  assert.throws(() => assertOrganizationScope(undefined, "org-a"), /Organization scope denied/);
});
