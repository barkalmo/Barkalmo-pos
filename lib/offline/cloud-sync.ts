import { acknowledgeOfflineOperation, readOfflinePairingToken, readPendingOfflineOperations } from "./indexeddb-store";
import type { OfflineScope, OfflineStorageMode } from "./identity";
import { LanServerHttpError, sendOperationToLanServer } from "./lan-transport";

const BATCH_SIZE = 25;

function isRetryableLanFailure(error: unknown): boolean {
  if (error instanceof LanServerHttpError) return error.status >= 500;
  return error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError");
}
const SYNC_ENDPOINT = "/api/offline/sync";

export type CloudSyncResult = {
  accepted: number;
  pending: number;
  conflicts: Array<{ operationId: string; reason: string }>;
};

/**
 * Upload locally durable operations to the authenticated cloud inbox.
 * The pairing token is supplied by the caller and is never written by this module.
 * Local queue records are deleted only for IDs explicitly acknowledged by the cloud.
 */
export async function syncPendingOperationsToCloud(
  scope: OfflineScope,
  pairingToken: string,
  fetcher: typeof fetch = fetch,
): Promise<CloudSyncResult> {
  if (!pairingToken || pairingToken.length > 256) throw new Error("A valid paired-device token is required.");
  const pending = await readPendingOfflineOperations(scope);
  const conflicts: CloudSyncResult["conflicts"] = [];
  let acceptedCount = 0;

  for (let offset = 0; offset < pending.length; offset += BATCH_SIZE) {
    const batch = pending.slice(offset, offset + BATCH_SIZE);
    const response = await fetcher(SYNC_ENDPOINT, {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${pairingToken}`,
      },
      body: JSON.stringify({ operations: batch }),
    });
    if (!response.ok && response.status !== 207) {
      throw new Error(`Cloud sync failed (${response.status}). Local operations remain queued.`);
    }
    const result = await response.json() as {
      accepted?: unknown;
      conflicts?: unknown;
    };
    if (!Array.isArray(result.accepted) || !Array.isArray(result.conflicts)) {
      throw new Error("Cloud sync returned an invalid acknowledgement. Local operations remain queued.");
    }
    const acceptedIds = new Set(result.accepted.filter((id): id is string => typeof id === "string"));
    for (const operation of batch) {
      if (acceptedIds.has(operation.id)) {
        await acknowledgeOfflineOperation(scope, operation.id);
        acceptedCount += 1;
      }
    }
    for (const conflict of result.conflicts) {
      if (conflict && typeof conflict === "object" &&
          "operationId" in conflict && "reason" in conflict &&
          typeof conflict.operationId === "string" && typeof conflict.reason === "string") {
        conflicts.push({ operationId: conflict.operationId, reason: conflict.reason });
      }
    }
  }
  return { accepted: acceptedCount, pending: pending.length - acceptedCount, conflicts };
}

/**
 * Retry after browser connectivity returns and periodically while online.
 * The token provider should return a token held in the active device session,
 * not one read from an unencrypted browser storage location.
 */
export function startCloudSyncOnReconnect(
  scope: OfflineScope,
  getPairingToken: () => Promise<string | null>,
  onResult?: (result: CloudSyncResult | { error: string }) => void,
  intervalMs = 30_000,
): () => void {
  if (typeof window === "undefined") return () => {};
  let stopped = false;
  let running = false;

  const sync = async () => {
    if (stopped || running || !navigator.onLine) return;
    running = true;
    try {
      const token = await getPairingToken();
      if (!token || stopped) return;
      const result = await syncPendingOperationsToCloud(scope, token);
      if (!stopped) onResult?.(result);
    } catch (error) {
      if (!stopped) onResult?.({ error: error instanceof Error ? error.message : "Offline sync failed." });
    } finally {
      running = false;
    }
  };

  window.addEventListener("online", sync);
  void sync();
  const interval = window.setInterval(sync, intervalMs);
  return () => {
    stopped = true;
    window.removeEventListener("online", sync);
    window.clearInterval(interval);
  };
}

export async function syncPendingOperationsToLanServer(
  scope: OfflineScope,
  lanServerUrl: string,
  pairingToken: string,
): Promise<{ accepted: number; pending: number }> {
  if (!pairingToken || pairingToken.length > 256) throw new Error("A valid paired-device token is required.");
  const pending = await readPendingOfflineOperations(scope);
  let accepted = 0;
  for (const operation of pending) {
    await sendOperationToLanServer(lanServerUrl, pairingToken, operation);
    await acknowledgeOfflineOperation(scope, operation.id);
    accepted += 1;
  }
  return { accepted, pending: pending.length - accepted };
}

export type OfflineSyncOptions = {
  mode: OfflineStorageMode;
  lanServerUrl?: string;
  getLanPairingToken?: () => Promise<string | null>;
  getCloudPairingToken?: () => Promise<string | null>;
  onResult?: (result: CloudSyncResult | { accepted: number; pending: number } | { error: string }) => void;
  intervalMs?: number;
};

/** Select the correct receiver and retry automatically when connectivity returns. */
export function startOfflineSync(
  scope: OfflineScope,
  options: OfflineSyncOptions,
): () => void {
  if (typeof window === "undefined") return () => {};
  let stopped = false;
  let running = false;
  const sync = async () => {
    if (stopped || running) return;
    running = true;
    try {
      let result: CloudSyncResult | { accepted: number; pending: number };
      if (options.mode === "DEVICE") {
        if (!navigator.onLine) return;
        const token = await (options.getCloudPairingToken ?? (() => readOfflinePairingToken(scope)))();
        if (!token || !navigator.onLine) return;
        result = await syncPendingOperationsToCloud(scope, token);
      } else {
        const lanToken = await (options.getLanPairingToken ?? (() => readOfflinePairingToken(scope)))();
        if (options.lanServerUrl && lanToken) {
          try {
            result = await syncPendingOperationsToLanServer(scope, options.lanServerUrl, lanToken);
          } catch (lanError) {
            if (options.mode !== "HYBRID" || !navigator.onLine || !isRetryableLanFailure(lanError)) throw lanError;
            const cloudToken = await (options.getCloudPairingToken ?? (() => readOfflinePairingToken(scope)))();
            if (!cloudToken || !navigator.onLine) throw lanError;
            result = await syncPendingOperationsToCloud(scope, cloudToken);
          }
        } else if (options.mode === "HYBRID" && navigator.onLine) {
          const cloudToken = await options.getCloudPairingToken?.();
          if (!cloudToken || !navigator.onLine) return;
          result = await syncPendingOperationsToCloud(scope, cloudToken);
        } else {
          return;
        }
      }
      if (!stopped) options.onResult?.(result);
    } catch (error) {
      if (!stopped) options.onResult?.({ error: error instanceof Error ? error.message : "Offline sync failed." });
    } finally {
      running = false;
    }
  };
  window.addEventListener("online", sync);
  void sync();
  const interval = window.setInterval(sync, options.intervalMs ?? 30_000);
  return () => {
    stopped = true;
    window.removeEventListener("online", sync);
    window.clearInterval(interval);
  };
}
