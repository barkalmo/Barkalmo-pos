import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

type Environment = "SANDBOX" | "PRODUCTION";
type TransactionType = "CustomerPayBillOnline" | "CustomerBuyGoodsOnline";

export type DecryptedMpesaConfiguration = {
  businessShortCode: string;
  transactionType: TransactionType;
  environment: Environment;
  consumerKey: string;
  consumerSecret: string;
  passkey: string;
};

function encryptionKey() {
  const encoded = process.env.MPESA_CONFIG_ENCRYPTION_KEY;
  if (!encoded) throw new Error("MPESA_CONFIG_ENCRYPTION_KEY is not configured.");
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) throw new Error("MPESA_CONFIG_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  return key;
}

export function encryptMpesaSecret(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map(part => part.toString("base64url")).join(".");
}

export function decryptMpesaSecret(value: string) {
  const [ivValue, tagValue, encryptedValue] = value.split(".");
  if (!ivValue || !tagValue || !encryptedValue) throw new Error("Stored M-Pesa credential is invalid.");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivValue, "base64url"));
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encryptedValue, "base64url")), decipher.final()]).toString("utf8");
}

export function normalizeKenyanPhone(value: string) {
  const digits = value.trim().replace(/[\s()-]/g, "").replace(/^\+/, "");
  const normalized = digits.startsWith("0") ? "254" + digits.slice(1) : digits;
  return /^254(?:7|1)\d{8}$/.test(normalized) ? normalized : null;
}

export function darajaTimestamp(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return get("year") + get("month") + get("day") + get("hour") + get("minute") + get("second");
}

export async function darajaStkPush(configuration: DecryptedMpesaConfiguration, input: {
  phoneNumber: string;
  amount: number;
  accountReference: string;
  transactionDesc: string;
  callbackUrl: string;
}) {
  const baseUrl = configuration.environment === "PRODUCTION" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";
  const basic = Buffer.from(configuration.consumerKey + ":" + configuration.consumerSecret).toString("base64");
  const tokenResponse = await fetch(baseUrl + "/oauth/v1/generate?grant_type=client_credentials", {
    headers: { Authorization: "Basic " + basic, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const tokenBody = await tokenResponse.json().catch(() => null) as { access_token?: string; errorMessage?: string } | null;
  if (!tokenResponse.ok || !tokenBody?.access_token) throw new Error("Daraja authentication failed. Check the merchant configuration.");
  const timestamp = darajaTimestamp();
  const password = Buffer.from(configuration.businessShortCode + configuration.passkey + timestamp).toString("base64");
  const payload = {
    BusinessShortCode: configuration.businessShortCode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: configuration.transactionType,
    Amount: input.amount,
    PartyA: input.phoneNumber,
    PartyB: configuration.businessShortCode,
    PhoneNumber: input.phoneNumber,
    CallBackURL: input.callbackUrl,
    AccountReference: input.accountReference.slice(0, 12),
    TransactionDesc: input.transactionDesc.slice(0, 13),
  };
  const response = await fetch(baseUrl + "/mpesa/stkpush/v1/processrequest", {
    method: "POST",
    headers: { Authorization: "Bearer " + tokenBody.access_token, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.json().catch(() => null) as {
    ResponseCode?: string; ResponseDescription?: string; CustomerMessage?: string;
    MerchantRequestID?: string; CheckoutRequestID?: string;
  } | null;
  if (!response.ok || body?.ResponseCode !== "0" || !body.CheckoutRequestID || !body.MerchantRequestID) {
    throw new Error(body?.ResponseDescription || "Daraja could not start the M-Pesa payment request.");
  }
  return {
    merchantRequestId: body.MerchantRequestID,
    checkoutRequestId: body.CheckoutRequestID,
    customerMessage: body.CustomerMessage || "Check the customer's phone to approve the M-Pesa prompt.",
  };
}

export async function darajaStkQuery(configuration: DecryptedMpesaConfiguration, checkoutRequestId: string) {
  const baseUrl = configuration.environment === "PRODUCTION" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";
  const basic = Buffer.from(configuration.consumerKey + ":" + configuration.consumerSecret).toString("base64");
  const tokenResponse = await fetch(baseUrl + "/oauth/v1/generate?grant_type=client_credentials", {
    headers: { Authorization: "Basic " + basic, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const tokenBody = await tokenResponse.json().catch(() => null) as { access_token?: string } | null;
  if (!tokenResponse.ok || !tokenBody?.access_token) throw new Error("Daraja authentication failed during payment verification.");
  const timestamp = darajaTimestamp();
  const password = Buffer.from(configuration.businessShortCode + configuration.passkey + timestamp).toString("base64");
  const response = await fetch(baseUrl + "/mpesa/stkpushquery/v1/query", {
    method: "POST",
    headers: { Authorization: "Bearer " + tokenBody.access_token, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      BusinessShortCode: configuration.businessShortCode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.json().catch(() => null) as {
    ResponseCode?: string; MerchantRequestID?: string; CheckoutRequestID?: string;
    ResultCode?: string; ResultDesc?: string;
  } | null;
  if (!response.ok || body?.ResponseCode !== "0" || !body.ResultCode ||
      body.CheckoutRequestID !== checkoutRequestId || !body.MerchantRequestID) {
    throw new Error("Daraja could not confirm the final M-Pesa transaction status.");
  }
  return {
    merchantRequestId: body.MerchantRequestID,
    checkoutRequestId: body.CheckoutRequestID,
    resultCode: body.ResultCode,
    resultDescription: body.ResultDesc || "",
  };
}

export function serializeMpesaConfiguration(configuration: {
  businessShortCode: string; transactionType: string; environment: string; enabled: boolean;
}) {
  return {
    businessShortCode: configuration.businessShortCode,
    transactionType: configuration.transactionType,
    environment: configuration.environment,
    enabled: configuration.enabled,
    credentialsConfigured: true,
  };
}

export function decimalToWholeKes(value: { isInteger(): boolean; isPositive(): boolean; toNumber(): number }) {
  const amount = value.toNumber();
  if (!value.isInteger() || !value.isPositive() || !Number.isSafeInteger(amount)) return null;
  return amount;
}
