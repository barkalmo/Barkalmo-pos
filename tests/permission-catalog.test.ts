import assert from "node:assert/strict";
import test from "node:test";
import { PERMISSION_CATALOG } from "../lib/domain/permission-catalog.ts";

test("permission catalogue contains unique codes", () => {
  const codes = PERMISSION_CATALOG.map(([code]) => code);
  assert.equal(new Set(codes).size, codes.length);
});

test("new organization owners receive the permissions required by live modules", () => {
  const codes = new Set(PERMISSION_CATALOG.map(([code]) => code));
  for (const required of [
    "employees.invite",
    "employees.roles.assign",
    "branches.manage",
    "products.manage",
    "inventory.count.manage",
    "inventory.transfer",
    "sales.create",
    "sales.refund",
    "purchasing.manage",
    "customers.manage",
    "promotions.read",
    "promotions.manage",
    "online_orders.read",
    "online_orders.manage",
    "finance.manage",
    "reports.read",
    "audit.read",
    "leave.read",
    "leave.manage",
    "payroll.read",
    "payroll.manage",
    "payroll.approve",
    "accounting.read",
    "accounting.manage",
    "devices.read",
    "devices.manage",
  ] as const) {
    assert.ok(codes.has(required), `missing owner permission: ${required}`);
  }
});
