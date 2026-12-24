import assert from "node:assert/strict";
import test from "node:test";

import { calculateCashVariance, calculateExpectedCash } from "../lib/domain/cashout-calculation.ts";

test("expected drawer cash includes opening float, cash sales and paid-in, less paid-out", () => {
  assert.equal(calculateExpectedCash({
    openingFloat: "1000.00",
    cashSales: "2450.50",
    paidIn: "100.00",
    paidOut: "350.25",
  }), "3200.25");
});

test("expected cash treats non-cash sales as excluded from cash drawer", () => {
  assert.equal(calculateExpectedCash({
    openingFloat: "500",
    cashSales: "0",
    paidIn: "0",
    paidOut: "0",
  }), "500.00");
});

test("cash variance distinguishes shortage, overage and exact reconciliation", () => {
  assert.equal(calculateCashVariance("990.00", "1000.00"), "-10.00");
  assert.equal(calculateCashVariance("1012.50", "1000.00"), "12.50");
  assert.equal(calculateCashVariance("1000", "1000.00"), "0.00");
});

test("drawer calculations avoid floating point rounding", () => {
  assert.equal(calculateExpectedCash({
    openingFloat: "0.10",
    cashSales: "0.20",
    paidIn: "0.10",
    paidOut: "0.30",
  }), "0.10");
});

test("drawer calculations reject malformed or over-precision money values", () => {
  assert.throws(() => calculateExpectedCash({
    openingFloat: "1.001",
    cashSales: "0",
    paidIn: "0",
    paidOut: "0",
  }), /decimal places/);
  assert.throws(() => calculateCashVariance("1.00", "1.001"), /decimal places/);
});
