import type { OfflineOperation } from "./identity";

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  return a === 10 || a === 127 || (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

/** Restrict LAN targets to local addresses and HTTPS; never send branch records to public hosts. */
export function validateLanServerUrl(raw: string): URL {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const localHost = host === "localhost" || host.endsWith(".local") ||
    isPrivateIpv4(host) || host === "::1" || host.startsWith("fe80:");
  if (!localHost || url.protocol !== "https:" ||
      url.username || url.password || url.search || url.hash) {
    throw new Error("LAN server must use HTTPS on a local network address without embedded credentials, query strings or fragments.");
  }
  return url;
}

export type LanSyncAcknowledgement = { operationId: string; accepted: true };

export class LanServerHttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Branch server sync failed (${status}).`);
    this.status = status;
    this.name = "LanServerHttpError";
  }
}

/** Pairing tokens are supplied at call time and are never persisted by this module. */
export async function sendOperationToLanServer<T>(
  baseUrl: string,
  pairingToken: string,
  operation: OfflineOperation<T>,
): Promise<LanSyncAcknowledgement> {
  if (!pairingToken || pairingToken.length > 2048) throw new Error("A valid branch-device pairing token is required.");
  const base = validateLanServerUrl(baseUrl);
  const endpoint = new URL("/v1/sync", base);
  const response = await fetch(endpoint, {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${pairingToken}`,
      "Idempotency-Key": operation.id,
    },
    body: JSON.stringify(operation),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new LanServerHttpError(response.status);
  const result = await response.json() as Partial<LanSyncAcknowledgement>;
  if (result.operationId !== operation.id || result.accepted !== true) {
    throw new Error("Branch server did not confirm durable acceptance of this operation.");
  }
  return { operationId: result.operationId, accepted: true };
}
