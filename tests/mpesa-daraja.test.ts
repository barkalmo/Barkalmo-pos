import assert from "node:assert/strict";
import test from "node:test";
import {
  darajaTimestamp,
  decimalToWholeKes,
  decryptMpesaSecret,
  encryptMpesaSecret,
  normalizeKenyanPhone,
} from "../lib/payments/mpesa-daraja.ts";

test("Kenyan phone numbers normalize to Daraja international format", () => {
  assert.equal(normalizeKenyanPhone("0712 345 678"), "254712345678");
  assert.equal(normalizeKenyanPhone("+254 112 345 678"), "254112345678");
  assert.equal(normalizeKenyanPhone("254712345678"), "254712345678");
  assert.equal(normalizeKenyanPhone("079123"), null);
  assert.equal(normalizeKenyanPhone("254812345678"), null);
});

test("Daraja timestamps are 14-digit EAT timestamps", () => {
  assert.match(darajaTimestamp(new Date("2026-12-26T09:10:11.000Z")), /^\d{14}$/);
});

test("merchant secrets are encrypted and can be decrypted only with configured key", () => {
  process.env.MPESA_CONFIG_ENCRYPTION_KEY = Buffer.from("barkalmo-test-encryption-key-32b").toString("base64");
  const secret = "daraja-consumer-secret";
  const encrypted = encryptMpesaSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.equal(decryptMpesaSecret(encrypted), secret);
  assert.equal(encrypted.split(".").length, 3);
});

test("invalid encryption key is rejected instead of storing plaintext", () => {
  process.env.MPESA_CONFIG_ENCRYPTION_KEY = Buffer.from("short").toString("base64");
  assert.throws(() => encryptMpesaSecret("secret"), /32-byte key/);
});

function decimal(value: number) {
  return { isInteger: () => Number.isInteger(value), isPositive: () => value > 0, toNumber: () => value };
}

test("STK push amount must be a positive whole-KES safe integer", () => {
  assert.equal(decimalToWholeKes(decimal(125)), 125);
  assert.equal(decimalToWholeKes(decimal(125.5)), null);
  assert.equal(decimalToWholeKes(decimal(0)), null);
  assert.equal(decimalToWholeKes(decimal(Number.MAX_SAFE_INTEGER + 1)), null);
});
