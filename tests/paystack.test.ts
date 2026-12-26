import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { verifyPaystackWebhookSignature } from "../lib/payments/paystack.ts";

const rawBody = Buffer.from('{"event":"charge.success","data":{"reference":"BK123"}}');
const secretKey = "sk_test_unit_test_secret";
const webhookSecret = "whsec_unit_test_webhook_secret";

test("Paystack legacy webhook signature verifies the exact raw body", () => {
  const signature = createHmac("sha512", secretKey).update(rawBody).digest("hex");
  assert.equal(verifyPaystackWebhookSignature({
    rawBody,
    paystackSignature: null,
    legacySignature: signature,
    secretKey,
  }), true);
  assert.equal(verifyPaystackWebhookSignature({
    rawBody: Buffer.from(rawBody.toString() + " "),
    paystackSignature: null,
    legacySignature: signature,
    secretKey,
  }), false);
});

test("Paystack timestamped webhook signature verifies and rejects stale timestamps", () => {
  const now = 1_800_000_000_000;
  const timestamp = String(Math.floor(now / 1000));
  const signature = createHmac("sha512", webhookSecret)
    .update(timestamp + ".")
    .update(rawBody)
    .digest("hex");
  const header = `t=${timestamp},v1=whk_test_key:${signature}`;

  assert.equal(verifyPaystackWebhookSignature({
    rawBody,
    paystackSignature: header,
    legacySignature: null,
    secretKey,
    webhookSecret,
    now,
  }), true);

  assert.equal(verifyPaystackWebhookSignature({
    rawBody,
    paystackSignature: header,
    legacySignature: null,
    secretKey,
    webhookSecret,
    now: now + 301_000,
  }), false);
});

test("Paystack webhook signature rejects legacy fallback when the new signing header is present but invalid", () => {
  const legacy = createHmac("sha512", secretKey).update(rawBody).digest("hex");
  assert.equal(verifyPaystackWebhookSignature({
    rawBody,
    paystackSignature: "t=1800000000,v1=whk_test_key:" + "0".repeat(128),
    legacySignature: legacy,
    secretKey,
    webhookSecret,
    now: 1_800_000_000_000,
  }), false);
});

test("Paystack webhook signature rejects tampered signatures", () => {
  assert.equal(verifyPaystackWebhookSignature({
    rawBody,
    paystackSignature: "t=1800000000,v1=whk_test_key:" + "0".repeat(128),
    legacySignature: "0".repeat(128),
    secretKey,
    webhookSecret,
    now: 1_800_000_000_000,
  }), false);
});
