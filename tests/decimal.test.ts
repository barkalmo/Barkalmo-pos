import assert from "node:assert/strict";
import test from "node:test";

import { decimalToInteger, formatIntegerDecimal, addMoney } from "../lib/domain/decimal.ts";

test("decimal conversion preserves exact minor units", () => {
  assert.equal(decimalToInteger("12.34", 2), 1234n);
  assert.equal(decimalToInteger("0.5", 2), 50n);
  assert.equal(decimalToInteger("-7.05", 2), -705n);
  assert.equal(decimalToInteger("  +9  ", 0), 9n);
});

test("decimal conversion rejects invalid precision and values", () => {
  assert.throws(() => decimalToInteger("1.234", 2), /decimal places/);
  assert.throws(() => decimalToInteger("1.2.3", 2), /Invalid decimal/);
  assert.throws(() => decimalToInteger("1", -1), /Scale/);
  assert.throws(() => decimalToInteger("1", 9), /Scale/);
});

test("integer formatting handles signs and zero scale", () => {
  assert.equal(formatIntegerDecimal(1234n, 2), "12.34");
  assert.equal(formatIntegerDecimal(-5n, 2), "-0.05");
  assert.equal(formatIntegerDecimal(7n, 0), "7");
  assert.equal(formatIntegerDecimal(0n, 2), "0.00");
});

test("money addition remains exact beyond JavaScript safe integer range", () => {
  assert.equal(addMoney(900719925474099300n, 25n), 900719925474099325n);
});
