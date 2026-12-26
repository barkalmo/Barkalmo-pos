import { createHmac, timingSafeEqual } from "node:crypto";

type PaystackEnvironment = "TEST" | "LIVE";

const API_BASE = "https://api.paystack.co";

export async function initializePaystackTransaction(input: {
  secretKey: string;
  environment: PaystackEnvironment;
  email: string;
  amountSubunits: number;
  currencyCode: string;
  reference: string;
  callbackUrl: string;
  metadata: Record<string, string>;
}) {
  const response = await fetch(API_BASE + "/transaction/initialize", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + input.secretKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      email: input.email,
      amount: input.amountSubunits,
      currency: "KES",
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: input.metadata,
      channels: ["card", "mobile_money", "bank", "bank_transfer", "ussd"],
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.json().catch(() => null) as {
    status?: boolean;
    message?: string;
    data?: { authorization_url?: string; access_code?: string; reference?: string };
  } | null;
  if (!response.ok || !body?.status || !body.data?.authorization_url || body.data.reference !== input.reference) {
    throw new Error(body?.message || "Paystack could not initialize the checkout session.");
  }
  return {
    authorizationUrl: body.data.authorization_url,
    accessCode: body.data.access_code || "",
    reference: body.data.reference,
  };
}

export async function verifyPaystackTransaction(secretKey: string, reference: string) {
  const response = await fetch(API_BASE + "/transaction/verify/" + encodeURIComponent(reference), {
    headers: { Authorization: "Bearer " + secretKey, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.json().catch(() => null) as {
    status?: boolean;
    message?: string;
    data?: {
      status?: string;
      reference?: string;
      amount?: number;
      currency?: string;
      paid_at?: string | null;
      metadata?: Record<string, unknown> | string | null;
    };
  } | null;
  if (!response.ok || !body?.status || !body.data) {
    throw new Error(body?.message || "Paystack transaction verification failed.");
  }
  return body.data;
}

function safeHexEqual(expectedHex: string, receivedHex: string) {
  if (!/^[0-9a-f]{128}$/i.test(receivedHex) || !/^[0-9a-f]{128}$/i.test(expectedHex)) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const received = Buffer.from(receivedHex, "hex");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function verifyPaystackWebhookSignature(input: {
  rawBody: Buffer;
  paystackSignature: string | null;
  legacySignature: string | null;
  secretKey: string;
  webhookSecret?: string | null;
  now?: number;
}) {
  const { rawBody, paystackSignature, legacySignature, secretKey, webhookSecret } = input;

  if (paystackSignature && webhookSecret) {
    const fields = paystackSignature.split(",").map(value => value.trim());
    const timestamp = fields.find(value => value.startsWith("t="))?.slice(2);
    const timestampNumber = Number(timestamp);
    const nowSeconds = Math.floor((input.now ?? Date.now()) / 1000);
    if (!timestamp || !Number.isInteger(timestampNumber) || Math.abs(nowSeconds - timestampNumber) > 300) {
      return false;
    }
    const expected = createHmac("sha512", webhookSecret)
      .update(timestamp + ".")
      .update(rawBody)
      .digest("hex");
    const signatures = fields
      .filter(value => value.startsWith("v1="))
      .map(value => value.slice(3).split(":").at(-1) || "");
    if (signatures.some(signature => safeHexEqual(expected, signature))) return true;
  }

  if (legacySignature) {
    const expected = createHmac("sha512", secretKey).update(rawBody).digest("hex");
    if (safeHexEqual(expected, legacySignature)) return true;
  }
  return false;
}
