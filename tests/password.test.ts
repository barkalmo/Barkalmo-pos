import assert from "node:assert/strict";
import test from "node:test";

import { hashPassword, verifyPassword } from "../lib/auth/password.ts";

test("password hashes are salted and verify only the matching password", async () => {
  const first = await hashPassword("correct-horse-battery-staple");
  const second = await hashPassword("correct-horse-battery-staple");

  assert.notEqual(first, second);
  assert.equal(await verifyPassword("correct-horse-battery-staple", first), true);
  assert.equal(await verifyPassword("different-password-value", first), false);
});

test("password hashing enforces the configured length boundaries", async () => {
  await assert.rejects(() => hashPassword("short"), /12 and 256/);
  await assert.rejects(() => hashPassword("x".repeat(257)), /12 and 256/);
});

test("password verification safely rejects missing and malformed hashes", async () => {
  assert.equal(await verifyPassword("any-password", null), false);
  assert.equal(await verifyPassword("any-password", "not-a-scrypt-hash"), false);
  assert.equal(await verifyPassword("any-password", "scrypt$1$1$1$bad$bad"), false);
});
