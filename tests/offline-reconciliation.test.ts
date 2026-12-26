import assert from "node:assert/strict";
import test from "node:test";
import { matchesOfflineCashDraft } from "../lib/offline/reconcile.ts";

const cart = new Map([["product-a", "2.5"], ["product-b", "1"]]);

test("matches an offline cash draft to the cashier-confirmed cart", () => {
  assert.equal(matchesOfflineCashDraft({
    paymentMethod: "CASH",
    lines: [
      { productId: "product-a", quantity: "2.500", displayedUnitPrice: "10.00" },
      { productId: "product-b", quantity: "1.0", displayedUnitPrice: "20.00" },
    ],
  }, cart), true);
});

test("rejects changed quantities or product sets", () => {
  assert.equal(matchesOfflineCashDraft({ paymentMethod: "CASH", lines: [{ productId: "product-a", quantity: "2" }, { productId: "product-b", quantity: "1" }] }, cart), false);
  assert.equal(matchesOfflineCashDraft({ paymentMethod: "CASH", lines: [{ productId: "product-a", quantity: "2.5" }, { productId: "product-c", quantity: "1" }] }, cart), false);
});

test("rejects duplicate, malformed and non-cash drafts", () => {
  assert.equal(matchesOfflineCashDraft({ paymentMethod: "CASH", lines: [{ productId: "product-a", quantity: "1" }, { productId: "product-a", quantity: "1" }] }, new Map([["product-a", "2"]])), false);
  assert.equal(matchesOfflineCashDraft({ paymentMethod: "CARD", lines: [{ productId: "product-a", quantity: "2.5" }, { productId: "product-b", quantity: "1" }] }, cart), false);
  assert.equal(matchesOfflineCashDraft({ paymentMethod: "CASH", lines: [{ productId: "product-a", quantity: "0" }, { productId: "product-b", quantity: "1" }] }, cart), false);
  assert.equal(matchesOfflineCashDraft(null, cart), false);
});
