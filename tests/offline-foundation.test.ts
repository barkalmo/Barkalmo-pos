import assert from "node:assert/strict";
import testCase from "node:test";
import { offlineNamespace, isExternalPaymentMethod } from "../lib/offline/identity.ts";
import { validateLanServerUrl } from "../lib/offline/lan-transport.ts";

testCase("offline namespace isolates organisation, branch and terminal", () => {
  assert.equal(offlineNamespace({ organizationId: "org-a", branchId: "branch-1", deviceId: "pos-1" }), "org-a:branch-1:pos-1");
  assert.notEqual(offlineNamespace({ organizationId: "org-a", branchId: "branch-1", deviceId: "pos-1" }), offlineNamespace({ organizationId: "org-a", branchId: "branch-2", deviceId: "pos-1" }));
  assert.throws(() => offlineNamespace({ organizationId: "../org", branchId: "branch-1", deviceId: "pos-1" }));
});

testCase("external payment methods cannot be completed offline", () => {
  assert.equal(isExternalPaymentMethod("MOBILE_MONEY"), true);
  assert.equal(isExternalPaymentMethod("CARD"), true);
  assert.equal(isExternalPaymentMethod("CASH"), false);
});

testCase("LAN transport requires HTTPS and rejects public or credential-bearing URLs", () => {
  assert.equal(validateLanServerUrl("https://192.168.1.20:8787").hostname, "192.168.1.20");
  assert.equal(validateLanServerUrl("https://branch-pos.local").hostname, "branch-pos.local");
  assert.throws(() => validateLanServerUrl("https://example.com"));
  assert.throws(() => validateLanServerUrl("http://192.168.1.20:8787"));
  assert.throws(() => validateLanServerUrl("https://user:pass@192.168.1.20"));
});
