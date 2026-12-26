import assert from "node:assert/strict";
import test from "node:test";
import { findProductForScan } from "../lib/domain/barcode-scanner.ts";

const products = [
  { id: "one", sku: "SKU-001", codes: [{ value: "6001234567890" }] },
  { id: "two", sku: "SKU-002", codes: [{ value: "PLU-22" }] },
];

test("scanner resolver matches exact barcode and SKU values case-insensitively", () => {
  assert.equal(findProductForScan(products, " 6001234567890 ")?.id, "one");
  assert.equal(findProductForScan(products, "sku-002")?.id, "two");
});

test("scanner resolver rejects partial, empty and unknown values", () => {
  assert.equal(findProductForScan(products, "600123"), null);
  assert.equal(findProductForScan(products, "  "), null);
  assert.equal(findProductForScan(products, "not-a-code"), null);
});
